/* eslint-disable no-console */
import { WebSocketClient } from '../WebSocketClient';

class MockWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;

  static instances: MockWebSocket[] = [];

  public url: string;
  public readyState = MockWebSocket.CONNECTING;
  public onopen: (() => void) | null = null;
  public onmessage: ((ev: { data: string }) => void) | null = null;
  public onerror: ((err: unknown) => void) | null = null;
  public onclose: ((ev: { code: number; reason: string }) => void) | null = null;
  public prematureCloseCalls = 0;
  public cleanCloseCalls = 0;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  send(_data: string): void {}

  close(_code?: number, _reason?: string): void {
    if (this.readyState === MockWebSocket.CONNECTING) {
      this.prematureCloseCalls++;
    } else if (this.readyState === MockWebSocket.OPEN) {
      this.cleanCloseCalls++;
    }
    this.readyState = MockWebSocket.CLOSED;
  }

  simulateOpen(): void {
    this.readyState = MockWebSocket.OPEN;
    if (this.onopen) this.onopen();
  }
}

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

export async function runWebSocketClientTests(): Promise<number> {
  const g = globalThis as Record<string, unknown>;
  const prevWS = g.WebSocket;
  const prevDev = g.__DEV__;
  g.WebSocket = MockWebSocket;
  g.__DEV__ = false;

  let passed = 0;
  try {
    // 1. Single-flight ticket guard prevents parallel tokenProvider races
    MockWebSocket.instances = [];
    let ticketCalls = 0;
    let resolveTicket!: (t: string | null) => void;
    const client1 = new WebSocketClient('wss://api.example.com/api/v1/ws', () => {
      ticketCalls++;
      return new Promise<string | null>((res) => {
        resolveTicket = res;
      });
    });

    client1.connect();
    client1.resume();
    client1.connect();
    assert(ticketCalls === 1, `Expected 1 ticket call while pending, got ${ticketCalls}`);
    resolveTicket('ticket-1');
    await Promise.resolve();
    await Promise.resolve();
    assert(MockWebSocket.instances.length === 1, `Expected 1 WebSocket instance, got ${MockWebSocket.instances.length}`);
    client1.disconnect();
    passed++;

    // 2. pause() during async ticket fetch prevents opening a stale socket
    MockWebSocket.instances = [];
    let resolveStale!: (t: string | null) => void;
    const client2 = new WebSocketClient(
      'wss://api.example.com/api/v1/ws',
      () =>
        new Promise<string | null>((res) => {
          resolveStale = res;
        })
    );
    client2.connect();
    client2.pause();
    resolveStale('stale-ticket');
    await Promise.resolve();
    await Promise.resolve();
    assert(MockWebSocket.instances.length === 0, 'Expected 0 sockets after pause during ticket fetch');
    passed++;

    // 3. forceReconnect() on CONNECTING socket defers close() until open (zero premature closes)
    MockWebSocket.instances = [];
    let seq = 0;
    const client3 = new WebSocketClient('wss://api.example.com/api/v1/ws', async () => `t-${++seq}`);
    client3.connect();
    await Promise.resolve();
    await Promise.resolve();
    assert(MockWebSocket.instances.length === 1, 'Expected initial CONNECTING socket');
    const firstSock = MockWebSocket.instances[0];
    assert(firstSock.readyState === MockWebSocket.CONNECTING, 'First socket must still be CONNECTING');

    client3.forceReconnect();
    await Promise.resolve();
    await Promise.resolve();
    assert(firstSock.prematureCloseCalls === 0, 'Must never close() a CONNECTING WebSocket synchronously');
    firstSock.simulateOpen();
    assert(firstSock.cleanCloseCalls === 1, 'Superseded CONNECTING socket must close cleanly once open');
    assert(MockWebSocket.instances.length === 2, 'Expected fresh second socket after forceReconnect');
    client3.disconnect();
    passed++;
  } finally {
    g.WebSocket = prevWS;
    g.__DEV__ = prevDev;
  }
  return passed;
}

runWebSocketClientTests()
  .then((count) => {
    console.log(`WebSocketClient tests passed: ${count}`);
  })
  .catch((err) => {
    console.error(err);
    throw err;
  });
