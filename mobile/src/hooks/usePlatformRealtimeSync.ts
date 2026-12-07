import { useEffect, useRef } from 'react';
import { useWebSocket } from '@/context/WebSocketContext';

const PLATFORM_SYNC_EVENT_PREFIXES = [
  'user.',
  'club.updated',
  'club.staff.',
  'club_application.',
  'player.membership.',
  'membership.',
  'payment.',
  'support.',
];

/**
 * Subscribe Platform Admin screens to live WebSocket events so Overview,
 * Users, Clubs, and Applications refresh automatically across portals.
 */
export function usePlatformRealtimeSync(onSync: () => void, enabled: boolean = true) {
  const { subscribe } = useWebSocket();
  const onSyncRef = useRef(onSync);
  onSyncRef.current = onSync;

  useEffect(() => {
    if (!enabled) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = subscribe('*', (event) => {
      const eventType = String(event?.type || '');
      const matches = PLATFORM_SYNC_EVENT_PREFIXES.some((prefix) =>
        eventType.startsWith(prefix)
      );
      if (!matches) return;

      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        onSyncRef.current();
      }, 200);
    });

    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe();
    };
  }, [subscribe, enabled]);
}
