export const FLASH_CLASS = 'app-msg--flash';
export const FLASH_MS = 1600;

export interface FlashHandle {
  timer: number | null;
  element: HTMLElement | null;
}

export function createFlashHandle(): FlashHandle {
  return { timer: null, element: null };
}

export function findMessageElement(container: HTMLElement | null, id: number): HTMLElement | null {
  return container?.querySelector<HTMLElement>(`[data-message-id="${id}"]`) ?? null;
}

export function clearFlashTimer(handle: FlashHandle): void {
  if (handle.timer !== null) {
    window.clearTimeout(handle.timer);
    handle.timer = null;
  }
}

export function clearFlashState(handle: FlashHandle): void {
  clearFlashTimer(handle);
  handle.element?.classList.remove(FLASH_CLASS);
  handle.element = null;
}

export function flashMessageElement(el: HTMLElement, handle: FlashHandle): void {
  clearFlashTimer(handle);
  handle.element?.classList.remove(FLASH_CLASS);
  // Restart the animation when the same row is chosen twice.
  void el.offsetWidth;
  el.classList.add(FLASH_CLASS);
  handle.element = el;
  handle.timer = window.setTimeout(() => {
    el.classList.remove(FLASH_CLASS);
    if (handle.element === el) handle.element = null;
    handle.timer = null;
  }, FLASH_MS);
}

export function scrollAndFlashMessage(
  container: HTMLElement | null,
  id: number,
  handle: FlashHandle,
  behavior: ScrollBehavior = 'smooth',
): boolean {
  const el = findMessageElement(container, id);
  if (!el) return false;
  el.scrollIntoView({ block: 'center', behavior });
  flashMessageElement(el, handle);
  return true;
}

/** Parse a strictly positive integer `?message=<id>` param; invalid values return null. */
export function parseTargetMessageId(search: string): number | null {
  const raw = new URLSearchParams(search).get('message');
  if (raw === null || !/^[1-9]\d*$/.test(raw)) return null;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

/** Remove only the `message` query param while preserving any sibling query params. */
export function stripMessageParam(search: string): string {
  const params = new URLSearchParams(search);
  if (!params.has('message')) return search;
  params.delete('message');
  const next = params.toString();
  return next ? `?${next}` : '';
}

/** Read optional non-negative `targetMessageIndex` hint from router state. */
export function readTargetMessageIndex(state: unknown): number | null {
  const raw = (state as { targetMessageIndex?: unknown } | null)?.targetMessageIndex;
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 ? raw : null;
}

/** Strip only `targetMessageIndex` from router state, preserving sibling keys (e.g. `backTarget`). */
export function stripTargetMessageIndexState(state: unknown): unknown {
  if (typeof state !== 'object' || state === null || !('targetMessageIndex' in state)) {
    return state;
  }
  const rest = { ...(state as Record<string, unknown>) };
  delete rest.targetMessageIndex;
  return Object.keys(rest).length > 0 ? rest : null;
}
