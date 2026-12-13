import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from 'exo-shared/api';

export const COMPOSER_PLACEHOLDER_STORAGE_KEY = 'exo_composer_placeholder';
export const COMPOSER_PLACEHOLDER_MAX_LEN = 120;
export const DEFAULT_COMPOSER_PLACEHOLDER = '输入消息… (Enter 换行, Shift+Enter 发送)';
const UI_PREFS_URL = '/api/core/ui-prefs/';
const CHANGE_EVENT = 'exo:composer-placeholder-change';

interface UiPrefsEnvelope {
  composer_placeholder?: string | null;
}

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
  try {
    const res = (await apiFetch(UI_PREFS_URL)) as UiPrefsEnvelope | null;
    if (res && typeof res === 'object' && typeof res.composer_placeholder === 'string') {
      return res.composer_placeholder;
    }
    return null;
  } catch {
    return null;
  }
}

export async function saveComposerPlaceholder(value: string): Promise<string | null> {
  const normalized = value.trim().slice(0, COMPOSER_PLACEHOLDER_MAX_LEN);
  try {
    const res = (await apiFetch(UI_PREFS_URL, {
      method: 'PATCH',
      body: JSON.stringify({ composer_placeholder: normalized }),
    })) as UiPrefsEnvelope | null;
    if (res && typeof res === 'object' && typeof res.composer_placeholder === 'string') {
      return res.composer_placeholder;
    }
    return normalized;
  } catch {
    return null;
  }
}

export interface UseComposerPlaceholderOptions {
  /** Hydrate from GET /api/core/ui-prefs/ when true (e.g. composer mount or HUD open). */
  hydrate?: boolean;
}

export function useComposerPlaceholder(options: UseComposerPlaceholderOptions = {}) {
  const { hydrate = false } = options;
  const [customPlaceholder, setCustomPlaceholder] = useState<string>(() => readComposerPlaceholder());
  const saveTimerRef = useRef<number | null>(null);
  const dirtyRef = useRef(false);

  const clearSaveTimer = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearSaveTimer, [clearSaveTimer]);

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
        if (cancelled || remote === null || dirtyRef.current) return;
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
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [hydrate]);

  const commitToServer = useCallback(
    (value: string) => {
      clearSaveTimer();
      dirtyRef.current = false;
      void saveComposerPlaceholder(value);
    },
    [clearSaveTimer],
  );

  const setPlaceholder = useCallback(
    (value: string) => {
      const capped = value.slice(0, COMPOSER_PLACEHOLDER_MAX_LEN);
      dirtyRef.current = true;
      setCustomPlaceholder(capped);
      writeComposerPlaceholder(capped);
      clearSaveTimer();
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        dirtyRef.current = false;
        void saveComposerPlaceholder(capped);
      }, 450);
    },
    [clearSaveTimer],
  );

  const resetPlaceholder = useCallback(() => {
    clearSaveTimer();
    dirtyRef.current = false;
    setCustomPlaceholder('');
    writeComposerPlaceholder('');
    void saveComposerPlaceholder('');
  }, [clearSaveTimer]);

  return {
    customPlaceholder,
    effectivePlaceholder: customPlaceholder.trim() || DEFAULT_COMPOSER_PLACEHOLDER,
    setPlaceholder,
    commitPlaceholder: commitToServer,
    resetPlaceholder,
  };
}
