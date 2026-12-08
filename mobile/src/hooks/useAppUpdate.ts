/**
 * useAppUpdate
 *
 * Listens for genuine Service Worker update notifications exposed by +html.tsx
 * when a new PWA bundle finishes installing alongside an active controller.
 * Never shows a fake update banner; stays `isUpdateAvailable: false` until a
 * real update worker is waiting to activate.
 */

import { useCallback, useEffect, useState } from 'react';
import { Platform } from 'react-native';

interface AppUpdateGlobalState {
  available?: boolean;
  applying?: boolean;
  registration?: ServiceWorkerRegistration | null;
}

declare global {
  interface Window {
    __APP_UPDATE_STATE?: AppUpdateGlobalState;
    __APPLY_APP_UPDATE?: () => Promise<boolean>;
  }
}

export function useAppUpdate() {
  const [isUpdateAvailable, setIsUpdateAvailable] = useState<boolean>(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return false;
    return Boolean(window.__APP_UPDATE_STATE?.available);
  });
  const [isApplying, setIsApplying] = useState(false);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;

    const syncFromGlobal = () => {
      if (window.__APP_UPDATE_STATE?.available) {
        setIsUpdateAvailable(true);
      }
    };

    syncFromGlobal();

    const handleUpdateEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ available?: boolean }>).detail;
      if (detail?.available !== false) {
        setIsUpdateAvailable(true);
      } else {
        setIsUpdateAvailable(false);
        setIsApplying(false);
      }
    };

    window.addEventListener('app-update-available', handleUpdateEvent);
    return () => {
      window.removeEventListener('app-update-available', handleUpdateEvent);
    };
  }, []);

  const applyUpdate = useCallback(async () => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return false;
    if (typeof window.__APPLY_APP_UPDATE !== 'function') return false;

    setIsApplying(true);
    try {
      const triggered = await window.__APPLY_APP_UPDATE();
      if (!triggered) {
        setIsApplying(false);
      }
      return triggered;
    } catch {
      setIsApplying(false);
      return false;
    }
  }, []);

  return {
    isUpdateAvailable,
    isApplying,
    applyUpdate,
  };
}
