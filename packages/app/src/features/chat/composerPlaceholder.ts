import { useEffect, useState } from 'react';
import { apiFetch } from 'exo-shared/api';
import { NOTIFICATION_POLL_EVENT } from '../notifications/notificationContext';

export const COMPOSER_PLACEHOLDER_STORAGE_KEY = 'exo_composer_placeholder';
export const DEFAULT_COMPOSER_PLACEHOLDER = '输入消息… (Enter 换行, Shift+Enter 发送)';
const UI_PREFS_URL = '/api/core/ui-prefs/';
const CHANGE_EVENT = 'exo:composer-placeholder-change';

interface UiPrefsEnvelope {
  composer_placeholder?: string | null;
}

let inflightFetch: Promise<string | null> | null = null;

export function readComposerPlaceholder(): string {
  try {
    return window.localStorage.getItem(COMPOSER_PLACEHOLDER_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function writeComposerPlaceholder(value: string): void {
  try {
    if (value.length > 0) {
      window.localStorage.setItem(COMPOSER_PLACEHOLDER_STORAGE_KEY, value);
    } else {
      window.localStorage.removeItem(COMPOSER_PLACEHOLDER_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota/privacy errors; in-memory listeners still update.
  }
  window.dispatchEvent(new CustomEvent<string>(CHANGE_EVENT, { detail: value }));
}

export async function fetchComposerPlaceholder(): Promise<string | null> {
  if (inflightFetch) {
    return inflightFetch;
  }
  const req = (async (): Promise<string | null> => {
    try {
      const res = (await apiFetch(UI_PREFS_URL)) as UiPrefsEnvelope | null;
      if (res && typeof res === 'object' && typeof res.composer_placeholder === 'string') {
        return res.composer_placeholder;
      }
      return null;
    } catch {
      return null;
    }
  })();
  inflightFetch = req;
  try {
    return await req;
  } finally {
    if (inflightFetch === req) {
      inflightFetch = null;
    }
  }
}

export interface UseComposerPlaceholderOptions {
  /** Hydrate and poll-refresh from GET /api/core/ui-prefs/ when true (e.g. composer mount). */
  hydrate?: boolean;
}

export function useComposerPlaceholder(options: UseComposerPlaceholderOptions = {}) {
  const { hydrate = false } = options;
  const [customPlaceholder, setCustomPlaceholder] = useState<string>(() => readComposerPlaceholder());

  useEffect(() => {
    const onCustom = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      setCustomPlaceholder(typeof detail === 'string' ? detail : readComposerPlaceholder());
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === COMPOSER_PLACEHOLDER_STORAGE_KEY) {
        setCustomPlaceholder(event.newValue ?? '');
      }
    };
    window.addEventListener(CHANGE_EVENT, onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(CHANGE_EVENT, onCustom);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  useEffect(() => {
    if (!hydrate) return;
    let cancelled = false;
    const syncFromServer = () => {
      void fetchComposerPlaceholder().then((remote) => {
        if (cancelled || remote === null) return;
        if (remote !== readComposerPlaceholder()) {
          writeComposerPlaceholder(remote);
        } else {
          setCustomPlaceholder(remote);
        }
      });
    };
    syncFromServer();
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncFromServer();
      }
    };
    const onNotificationPoll = () => {
      syncFromServer();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener(NOTIFICATION_POLL_EVENT, onNotificationPoll);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener(NOTIFICATION_POLL_EVENT, onNotificationPoll);
    };
  }, [hydrate]);

  return {
    customPlaceholder,
    effectivePlaceholder: customPlaceholder.trim() || DEFAULT_COMPOSER_PLACEHOLDER,
  };
}
