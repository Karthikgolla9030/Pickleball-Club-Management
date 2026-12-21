import { useEffect, useRef } from 'react';
import { useWebSocket } from '@/context/WebSocketContext';

const PLATFORM_SYNC_EVENT_PREFIXES = [
  'user.',
  'club.updated',
  'club.staff.',
  'club_application.',
  'player.membership.',
  'membership.',
  'support.',
  'support_ticket.',
  'platform_settings.',
  'custom_role.',
  'staff_role.',
];

const _localListeners = new Set<() => void>();

/**
 * Immediately notify all mounted Platform Admin screens (Overview, Users, Clubs, Applications)
 * after a local mutation so counts and filtered lists update without waiting for manual refresh.
 */
export function notifyPlatformDataChanged() {
  _localListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Ignore individual subscriber errors
    }
  });
}

/**
 * Subscribe Platform Admin screens to live WebSocket events and local platform mutations
 * so Overview, Users, Clubs, and Applications refresh automatically across portals.
 */
export function usePlatformRealtimeSync(onSync: () => void, enabled: boolean = true) {
  const { subscribe } = useWebSocket();
  const onSyncRef = useRef(onSync);
  onSyncRef.current = onSync;

  useEffect(() => {
    if (!enabled) return;

    const localListener = () => onSyncRef.current();
    _localListeners.add(localListener);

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
      _localListeners.delete(localListener);
      if (timer) clearTimeout(timer);
      unsubscribe();
    };
  }, [subscribe, enabled]);
}
