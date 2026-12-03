/**
 * Pickleball — App Preferences Store
 *
 * Persists client-side user experience settings scoped per authenticated user:
 *   - Date format (YYYY-MM-DD, MM/DD/YYYY, DD/MM/YYYY)
 *   - Time format (12h, 24h)
 *   - System language
 *
 * Isolates stored preferences by user ID so one user's settings never
 * leak into another user's session on the same device.
 */

import { create } from 'zustand';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

export type DateFormat = 'YYYY-MM-DD' | 'MM/DD/YYYY' | 'DD/MM/YYYY';
export type TimeFormat = '12h' | '24h';

const PREF_KEY_PREFIX = 'pickleball_user_preferences_';
const DEFAULT_DATE_FORMAT: DateFormat = 'YYYY-MM-DD';
const DEFAULT_TIME_FORMAT: TimeFormat = '12h';
const DEFAULT_LANGUAGE = 'en';

interface StoredPreferences {
  dateFormat: DateFormat;
  timeFormat: TimeFormat;
  language: string;
}

interface AppPreferencesState {
  activeUserId: string | null;
  dateFormat: DateFormat;
  timeFormat: TimeFormat;
  language: string;
  isLoaded: boolean;

  setActiveUser: (userId: string | null) => Promise<void>;
  setDateFormat: (format: DateFormat) => void;
  setTimeFormat: (format: TimeFormat) => void;
  setLanguage: (lang: string) => void;
  loadPreferences: () => Promise<void>;
}

function getStorageKey(userId: string | null): string | null {
  if (!userId) return null;
  const safeId = userId.replace(/[^a-zA-Z0-9._-]/g, '_');
  return `${PREF_KEY_PREFIX}${safeId}`;
}

function getWebStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
    if (typeof localStorage !== 'undefined') {
      return localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

async function readStoredPreferences(storageKey: string): Promise<StoredPreferences | null> {
  let savedJson: string | null = null;
  if (Platform.OS === 'web') {
    const storage = getWebStorage();
    if (storage) {
      try {
        savedJson = storage.getItem(storageKey);
      } catch {
        savedJson = null;
      }
    }
  } else {
    try {
      savedJson = await SecureStore.getItemAsync(storageKey);
    } catch {
      savedJson = null;
    }
  }

  if (!savedJson) return null;
  try {
    const parsed = JSON.parse(savedJson);
    const dateFormat: DateFormat =
      parsed?.dateFormat === 'MM/DD/YYYY' || parsed?.dateFormat === 'DD/MM/YYYY'
        ? parsed.dateFormat
        : DEFAULT_DATE_FORMAT;
    const timeFormat: TimeFormat = parsed?.timeFormat === '24h' ? '24h' : DEFAULT_TIME_FORMAT;
    const language = typeof parsed?.language === 'string' && parsed.language ? parsed.language : DEFAULT_LANGUAGE;
    return { dateFormat, timeFormat, language };
  } catch {
    return null;
  }
}

async function persistPreferences(userId: string | null, prefs: StoredPreferences) {
  const storageKey = getStorageKey(userId);
  if (!storageKey) return;

  const json = JSON.stringify(prefs);
  if (Platform.OS === 'web') {
    const storage = getWebStorage();
    if (storage) {
      try {
        storage.setItem(storageKey, json);
      } catch {
        // Ignored
      }
    }
    return;
  }

  try {
    await SecureStore.setItemAsync(storageKey, json);
  } catch {
    // Ignored
  }
}

export const usePreferencesStore = create<AppPreferencesState>((set, get) => ({
  activeUserId: null,
  dateFormat: DEFAULT_DATE_FORMAT,
  timeFormat: DEFAULT_TIME_FORMAT,
  language: DEFAULT_LANGUAGE,
  isLoaded: false,

  setActiveUser: async (userId: string | null) => {
    const normalizedId = userId || null;
    if (!normalizedId) {
      set({
        activeUserId: null,
        dateFormat: DEFAULT_DATE_FORMAT,
        timeFormat: DEFAULT_TIME_FORMAT,
        language: DEFAULT_LANGUAGE,
        isLoaded: true,
      });
      return;
    }

    const storageKey = getStorageKey(normalizedId);
    const loaded = storageKey ? await readStoredPreferences(storageKey) : null;
    set({
      activeUserId: normalizedId,
      dateFormat: loaded?.dateFormat ?? DEFAULT_DATE_FORMAT,
      timeFormat: loaded?.timeFormat ?? DEFAULT_TIME_FORMAT,
      language: loaded?.language ?? DEFAULT_LANGUAGE,
      isLoaded: true,
    });
  },

  loadPreferences: async () => {
    const { activeUserId } = get();
    await get().setActiveUser(activeUserId);
  },

  setDateFormat: (format: DateFormat) => {
    set({ dateFormat: format });
    const { activeUserId, timeFormat, language } = get();
    void persistPreferences(activeUserId, { dateFormat: format, timeFormat, language });
  },

  setTimeFormat: (format: TimeFormat) => {
    set({ timeFormat: format });
    const { activeUserId, dateFormat, language } = get();
    void persistPreferences(activeUserId, { dateFormat, timeFormat: format, language });
  },

  setLanguage: (lang: string) => {
    set({ language: lang });
    const { activeUserId, dateFormat, timeFormat } = get();
    void persistPreferences(activeUserId, { dateFormat, timeFormat, language: lang });
  },
}));
