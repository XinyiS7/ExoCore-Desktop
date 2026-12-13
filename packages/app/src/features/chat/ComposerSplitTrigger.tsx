import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { ChevronUp } from 'lucide-react';

export interface ComposerSecondaryItem {
  id: string;
  label: string;
  ariaLabel: string;
  title?: string;
  icon: ReactNode;
  badge?: number;
  disabled?: boolean;
  active?: boolean;
  onSelect: () => void;
}

export interface ComposerOverrideButton {
  className?: string;
  ariaLabel: string;
  title?: string;
  disabled?: boolean;
  onClick: () => void;
  content: ReactNode;
}

export interface ComposerSplitTriggerProps {
  side: 'left' | 'right';
  primaryAriaLabel: string;
  primaryTitle?: string;
  primaryIcon: ReactNode;
  primaryDisabled?: boolean;
  primaryClassName?: string;
  primaryBadge?: number;
  onPrimaryClick: () => void;
  menuAriaLabel: string;
  caretAriaLabel: string;
  items: readonly ComposerSecondaryItem[];
  overrideButton?: ComposerOverrideButton | null;
  containerRef?: RefObject<HTMLDivElement | null>;
  primaryButtonRef?: RefObject<HTMLButtonElement | null>;
}

const LONG_PRESS_MS = 240;
const DRAG_UP_PX = 18;

/**
 * Dual-action composer trigger:
 * - Click fires the primary action (Image upload on left; Send on right).
 * - Long-press / drag-up (>= 240ms or > 18px up), desktop right-click, or
 *   clicking the subtle micro-caret opens a vertical secondary action menu.
 */
export function ComposerSplitTrigger({
  side,
  primaryAriaLabel,
  primaryTitle,
  primaryIcon,
  primaryDisabled = false,
  primaryClassName = '',
  primaryBadge,
  onPrimaryClick,
  menuAriaLabel,
  caretAriaLabel,
  items,
  overrideButton = null,
  containerRef,
  primaryButtonRef,
}: ComposerSplitTriggerProps) {
  const [open, setOpen] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const localRef = useRef<HTMLDivElement>(null);
  const hostRef = containerRef ?? localRef;
  const pressTimerRef = useRef<number | null>(null);
  const gestureRef = useRef<{
    pointerId: number;
    startY: number;
    openedByGesture: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);

  const clearTimer = useCallback(() => {
    if (pressTimerRef.current !== null) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimer, [clearTimer]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (hostRef.current && !hostRef.current.contains(e.target as Node)) {
        setOpen(false);
        setHoveredId(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setHoveredId(null);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, hostRef]);

  const handlePrimaryPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (items.length === 0) return;
    clearTimer();
    gestureRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      openedByGesture: false,
    };
    pressTimerRef.current = window.setTimeout(() => {
      pressTimerRef.current = null;
      if (!gestureRef.current) return;
      gestureRef.current.openedByGesture = true;
      suppressClickRef.current = true;
      setOpen(true);
    }, LONG_PRESS_MS);
  };

  const handlePrimaryPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    const dy = g.startY - e.clientY;
    if (!g.openedByGesture && dy >= DRAG_UP_PX) {
      clearTimer();
      g.openedByGesture = true;
      suppressClickRef.current = true;
      setOpen(true);
    }
    if (g.openedByGesture && typeof document.elementFromPoint === 'function') {
      const target = document.elementFromPoint(e.clientX, e.clientY);
      const itemEl = target?.closest<HTMLElement>('[data-composer-menu-item]');
      setHoveredId(itemEl?.dataset.composerMenuItem ?? null);
    }
  };

  const handlePrimaryPointerUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const g = gestureRef.current;
    clearTimer();
    gestureRef.current = null;
    if (!g || g.pointerId !== e.pointerId) return;
    if (g.openedByGesture && hoveredId) {
      const chosen = items.find((item) => item.id === hoveredId);
      if (chosen && !chosen.disabled) {
        setOpen(false);
        setHoveredId(null);
        chosen.onSelect();
      }
    }
  };

  const handlePrimaryPointerCancel = () => {
    clearTimer();
    gestureRef.current = null;
    setHoveredId(null);
  };

  const handlePrimaryClick = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    setOpen(false);
    onPrimaryClick();
  };

  const handleContextMenu = (e: ReactMouseEvent<HTMLButtonElement>) => {
    if (items.length === 0) return;
    e.preventDefault();
    setOpen((prev) => !prev);
  };

  useEffect(() => {
    if (overrideButton) {
      clearTimer();
      setOpen(false);
      setHoveredId(null);
    }
  }, [overrideButton, clearTimer]);

  return (
    <div
      ref={hostRef}
      className={`app-composer-split app-composer-split--${side}${open ? ' is-open' : ''}${
        overrideButton ? ' is-overridden' : ''
      }`}
    >
      {open && !overrideButton && items.length > 0 ? (
        <div
          className={`app-composer-menu app-composer-menu--${side}`}
          role="menu"
          aria-label={menuAriaLabel}
        >
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              data-composer-menu-item={item.id}
              className={`app-composer-menu-item${item.active ? ' is-active' : ''}${
                hoveredId === item.id ? ' is-hovered' : ''
              }`}
              disabled={item.disabled}
              aria-label={item.ariaLabel}
              title={item.title ?? item.label}
              onClick={() => {
                setOpen(false);
                setHoveredId(null);
                item.onSelect();
              }}
            >
              <span className="app-composer-menu-icon" aria-hidden="true">
                {item.icon}
              </span>
              <span className="app-composer-menu-label">{item.label}</span>
              {item.badge && item.badge > 0 ? (
                <span className="app-toy-toggle-badge">{item.badge}</span>
              ) : null}
            </button>
          ))}
        </div>
      ) : null}

      <div className="app-composer-split-btns">
        {overrideButton ? (
          <button
            ref={primaryButtonRef}
            type="button"
            className={overrideButton.className}
            disabled={overrideButton.disabled}
            aria-label={overrideButton.ariaLabel}
            title={overrideButton.title ?? overrideButton.ariaLabel}
            onClick={overrideButton.onClick}
          >
            {overrideButton.content}
          </button>
        ) : (
          <button
            ref={primaryButtonRef}
            type="button"
            className={`app-icon-btn app-composer-primary-btn ${primaryClassName}`.trim()}
            disabled={primaryDisabled}
            aria-label={primaryAriaLabel}
            title={primaryTitle ?? primaryAriaLabel}
            onClick={handlePrimaryClick}
            onContextMenu={handleContextMenu}
            onPointerDown={handlePrimaryPointerDown}
            onPointerMove={handlePrimaryPointerMove}
            onPointerUp={handlePrimaryPointerUp}
            onPointerCancel={handlePrimaryPointerCancel}
          >
            {primaryIcon}
            {primaryBadge && primaryBadge > 0 ? (
              <span className="app-toy-toggle-badge">{primaryBadge}</span>
            ) : null}
          </button>
        )}

        {!overrideButton && items.length > 0 ? (
          <button
            type="button"
            className="app-composer-caret-btn"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label={caretAriaLabel}
            title={caretAriaLabel}
            onClick={() => setOpen((prev) => !prev)}
          >
            <ChevronUp size={11} aria-hidden="true" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
