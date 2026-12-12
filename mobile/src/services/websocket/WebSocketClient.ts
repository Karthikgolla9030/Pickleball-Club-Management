/**
 * Aught2 Pickleball — Real-Time WebSocket Client
 *
 * Manages WebSocket connection to backend with:
 * - JWT authentication
 * - Exponential backoff auto-reconnection
 * - Heartbeat ping/pong (every 25s)
 * - Typed event subscription and delivery
 * - Disconnect & cleanup on logout
 */
/* eslint-disable no-console */

export interface WebSocketEvent<T = Record<string, unknown>> {
  event_id?: string;
  type: string;
  privacy?: string;
  data: T;
  club_id?: string | null;
  user_id?: string | null;
  timestamp: string;
}

export type WebSocketEventListener<T = Record<string, unknown>> = (
  event: WebSocketEvent<T>
) => void;

export class WebSocketClient {
  private url: string;
  private tokenProvider: () => Promise<string | null>;
  private socket: WebSocket | null = null;
  private isExplicitlyClosed = false;
  private isPaused = false;
  private reconnectAttempts = 0;
  private maxReconnectAttempts = 10;
  private baseReconnectDelayMs = 1500;
  private maxReconnectDelayMs = 15000;
  private reconnectTimeoutId: ReturnType<typeof setTimeout> | null = null;
  private pingIntervalId: ReturnType<typeof setInterval> | null = null;
  private listeners: Map<string, Set<WebSocketEventListener>> = new Map();
  private onConnectListeners: Set<() => void> = new Set();
  private pendingMessages: string[] = [];
  private isConnected = false;
  private seenEventIds: Set<string> = new Set();
  private seenEventOrder: string[] = [];
  private static readonly MAX_SEEN_EVENT_IDS = 200;

  constructor(
    wsUrl: string,
    tokenProvider: () => Promise<string | null>
  ) {
    this.url = wsUrl;
    this.tokenProvider = tokenProvider;
  }

  public connect(): void {
    this.isExplicitlyClosed = false;
    this.isPaused = false;
    this.reconnectAttempts = 0;
    this.initiateConnection();
  }

  /**
   * Forces closing any existing socket and opening a fresh connection using the current access token.
   * Ensures account switches or portal transitions never reuse an older user's server WebSocket.
   */
  public forceReconnect(): void {
    this.isExplicitlyClosed = false;
    this.isPaused = false;
    this.clearTimers();
    if (this.socket) {
      try {
        const sock = this.socket;
        this.socket = null;
        sock.close(1000, 'Session changed reconnect');
      } catch {}
    }
    this.isConnected = false;
    this.reconnectAttempts = 0;
    this.initiateConnection();
  }

  /**
   * Pauses WebSocket connection when the page enters Back-Forward Cache (bfcache),
   * freezes, or when the mobile app transitions to background.
   * Closes with standard normal closure code (1000) so browsers do not raise an error.
   */
  public pause(): void {
    this.isPaused = true;
    this.clearTimers();
    if (this.socket) {
      try {
        const sock = this.socket;
        this.socket = null;
        if (sock.readyState === WebSocket.OPEN || sock.readyState === WebSocket.CONNECTING) {
          sock.close(1000, 'Page entering bfcache or background');
        }
      } catch (err) {
        // Safe ignore
      }
    }
    this.isConnected = false;
  }

  /**
   * Resumes WebSocket connection when restored from bfcache or resumed from background.
   */
  public resume(): void {
    if (!this.isPaused && this.isConnected) return;
    this.isPaused = false;
    this.reconnectAttempts = 0;
    if (!this.isExplicitlyClosed) {
      this.initiateConnection();
    }
  }

  public disconnect(): void {
    this.isExplicitlyClosed = true;
    this.isPaused = false;
    this.clearTimers();
    if (this.socket) {
      try {
        const sock = this.socket;
        this.socket = null;
        sock.close(1000, 'Explicit client disconnect');
      } catch (err) {
        if (__DEV__) {
          console.warn('[WS] Error closing socket:', err);
        }
      }
    }
    this.isConnected = false;
  }

  public getConnected(): boolean {
    return this.isConnected;
  }

  public on(eventType: string, listener: WebSocketEventListener): () => void {
    if (!this.listeners.has(eventType)) {
      this.listeners.set(eventType, new Set());
    }
    this.listeners.get(eventType)!.add(listener);

    return () => {
      this.listeners.get(eventType)?.delete(listener);
    };
  }

  public onConnect(listener: () => void): () => void {
    this.onConnectListeners.add(listener);
    if (this.isConnected) {
      try {
        listener();
      } catch (err) {
        console.error('[WS] Error executing onConnect listener:', err);
      }
    }
    return () => {
      this.onConnectListeners.delete(listener);
    };
  }

  public send(action: string, payload: Record<string, unknown> = {}): void {
    const serialized = JSON.stringify({ action, ...payload });
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(serialized);
    } else if (!this.isExplicitlyClosed) {
      if (this.pendingMessages.length >= 25) {
        this.pendingMessages.shift();
      }
      this.pendingMessages.push(serialized);
    }
  }

  private async initiateConnection(): Promise<void> {
    if (this.isExplicitlyClosed || this.isPaused) return;

    // Avoid duplicate connection attempts if already open or connecting
    if (
      this.socket &&
      (this.socket.readyState === WebSocket.CONNECTING || this.socket.readyState === WebSocket.OPEN)
    ) {
      return;
    }

    this.clearTimers();
    try {
      const ticket = await this.tokenProvider();
      if (!ticket) {
        // No valid session or ticket available yet
        return;
      }

      if (this.isExplicitlyClosed || this.isPaused) return;

      const fullUrl = `${this.url}?ticket=${encodeURIComponent(ticket)}`;
      if (__DEV__) {
        console.log('[WS] Connecting to:', this.url);
      }

      const ws = new WebSocket(fullUrl);
      this.socket = ws;

      ws.onopen = () => {
        if (this.socket !== ws) {
          try { ws.close(); } catch {}
          return;
        }
        if (__DEV__) {
          console.log('[WS] Connected successfully');
        }
        this.isConnected = true;
        this.reconnectAttempts = 0;
        this.startPing();

        if (this.pendingMessages.length > 0) {
          const queued = [...this.pendingMessages];
          this.pendingMessages = [];
          for (const msg of queued) {
            try {
              ws.send(msg);
            } catch {}
          }
        }

        this.onConnectListeners.forEach((listener) => {
          try {
            listener();
          } catch (err) {
            console.error('[WS] onConnect callback error:', err);
          }
        });
      };

      ws.onmessage = (event) => {
        try {
          const parsed = JSON.parse(event.data);
          if (parsed.type === 'pong' || parsed.action === 'pong') {
            return;
          }

          if (parsed.event_id) {
            const eventId = String(parsed.event_id);
            if (this.seenEventIds.has(eventId)) {
              return;
            }
            this.seenEventIds.add(eventId);
            this.seenEventOrder.push(eventId);
            if (this.seenEventOrder.length > WebSocketClient.MAX_SEEN_EVENT_IDS) {
              const oldest = this.seenEventOrder.shift();
              if (oldest) this.seenEventIds.delete(oldest);
            }
          }

          if (parsed.type) {
            this.notifyListeners(parsed.type, parsed as WebSocketEvent);
            // Also notify wildcard listeners
            this.notifyListeners('*', parsed as WebSocketEvent);
          }
        } catch (err) {
          if (__DEV__) {
            console.warn('[WS] Failed to parse message:', event.data, err);
          }
        }
      };

      ws.onerror = (error) => {
        if (this.isPaused) {
          // Expected when browser enters bfcache or background
          return;
        }
        // Browser WebSocket onerror events on Web are bare Events without details; onclose handles reconnection
        if (__DEV__) {
          console.debug('[WS] Socket error (connection recovery handled in onclose):', (error as any)?.message || error);
        }
      };

      ws.onclose = (event) => {
        if (this.socket === ws) {
          this.socket = null;
        }
        if (__DEV__) {
          console.log('[WS] Disconnected, code:', event.code, 'reason:', event.reason);
        }
        this.isConnected = false;
        this.clearTimers();

        // Stop automatic reconnect on policy violation or auth rejection (code 1008 or 4000-4999)
        if (event.code === 1008 || (event.code >= 4000 && event.code < 5000)) {
          if (__DEV__) {
            console.warn(`[WS] Connection closed due to auth or policy rejection (code ${event.code}). Auto-reconnect stopped.`);
          }
          return;
        }

        if (!this.isExplicitlyClosed && !this.isPaused) {
          this.scheduleReconnect();
        }
      };
    } catch (err) {
      if (__DEV__) {
        console.log('[WS] Connection initialization issue:', err);
      }
      if (!this.isExplicitlyClosed && !this.isPaused) {
        this.scheduleReconnect();
      }
    }
  }

  private scheduleReconnect(): void {
    if (this.isExplicitlyClosed || this.isPaused) return;

    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      if (__DEV__) {
        console.log('[WS] Max reconnect attempts reached. Pausing automatic retries until resume/reconnect.');
      }
      return;
    }

    const jitter = Math.floor(Math.random() * 500);
    const delay = Math.min(
      this.baseReconnectDelayMs * Math.pow(1.5, this.reconnectAttempts) + jitter,
      this.maxReconnectDelayMs
    );
    this.reconnectAttempts++;

    if (__DEV__) {
      console.log(`[WS] Scheduling reconnect in ${delay}ms (attempt #${this.reconnectAttempts})`);
    }
    this.reconnectTimeoutId = setTimeout(() => {
      this.initiateConnection();
    }, delay);
  }

  private startPing(): void {
    this.clearPing();
    this.pingIntervalId = setInterval(() => {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        this.socket.send(JSON.stringify({ action: 'ping' }));
      }
    }, 25000);
  }

  private clearPing(): void {
    if (this.pingIntervalId) {
      clearInterval(this.pingIntervalId);
      this.pingIntervalId = null;
    }
  }

  private clearTimers(): void {
    this.clearPing();
    if (this.reconnectTimeoutId) {
      clearTimeout(this.reconnectTimeoutId);
      this.reconnectTimeoutId = null;
    }
  }

  private notifyListeners(type: string, event: WebSocketEvent): void {
    const set = this.listeners.get(type);
    if (!set) return;

    set.forEach((listener) => {
      try {
        listener(event);
      } catch (err) {
        console.error(`[WS] Error in listener for event ${type}:`, err);
      }
    });
  }
}
