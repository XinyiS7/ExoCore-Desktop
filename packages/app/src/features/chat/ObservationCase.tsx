import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { Maximize2, X } from 'lucide-react';
import { ThemeSlotIcon } from '../../themes/ThemeSlotIcon';
import { useThemePack } from '../../themes/useThemePack';
import { useDialogA11y } from './dialogA11y';

const InsideObservationCaseContext = createContext(false);

function useInsideObservationCase(): boolean {
  return useContext(InsideObservationCaseContext);
}

/** Wraps children in an ObservationCase only when not already nested inside one. */
export function TopLevelObservationCase({ kind, children, title }: ObservationCaseProps) {
  const nested = useInsideObservationCase();
  if (nested) return <>{children}</>;
  return (
    <ObservationCase kind={kind} title={title}>
      {children}
    </ObservationCase>
  );
}

export interface ObservationCaseProps {
  kind: 'html' | 'image';
  children: ReactNode;
  title?: string;
}

/**
 * Shared specimen/observation container for block-level embedded Raw HTML
 * and AI-generated image presentations. Theme packs can supply custom 9-slice
 * frame styling and an expand sigil; defaults fall back to a crisp hairline frame.
 */
export function ObservationCase({ kind, children, title }: ObservationCaseProps) {
  const activePack = useThemePack();
  const [expanded, setExpanded] = useState(false);
  const innerRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setExpanded(false), []);
  const dialogRef = useDialogA11y(expanded, close);

  const handleExpand = () => {
    if (kind === 'image') {
      // Reuse AttachmentImage's native lightbox when present so image zooming
      // stays single-sourced without duplicate overlays.
      const thumbBtn = innerRef.current?.querySelector<HTMLButtonElement>('button.app-att-thumb');
      if (thumbBtn) {
        thumbBtn.click();
        return;
      }
    }
    setExpanded(true);
  };

  const expandLabel = kind === 'image' ? '放大查看生成图像' : '全屏查看内嵌视图';
  const themedFrame = activePack.decor?.observationCaseFrame === 'themed';

  return (
    <InsideObservationCaseContext.Provider value={true}>
      <div
        className={`app-obs-case app-obs-case--${kind}${themedFrame ? ' app-obs-case--themed' : ''}`}
        data-obs-kind={kind}
      >
        <button
          type="button"
          className="app-obs-case-expand"
          onClick={handleExpand}
          aria-label={expandLabel}
          title={expandLabel}
        >
          <ThemeSlotIcon
            slot="caseExpand"
            size={14}
            fallback={<Maximize2 size={14} aria-hidden="true" />}
          />
        </button>

        <div ref={innerRef} className="app-obs-case-inner">
          {children}
        </div>
      </div>

      {expanded ? (
        <div
          className="app-obs-modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) close();
          }}
        >
          <section
            ref={dialogRef}
            className="app-obs-modal"
            role="dialog"
            aria-modal="true"
            aria-label={title ?? (kind === 'image' ? '生成图像预览' : '内嵌视图全屏预览')}
          >
            <header className="app-obs-modal-head">
              <span className="app-obs-modal-title">
                {title ?? (kind === 'image' ? '图像观察窗' : '内嵌观察窗')}
              </span>
              <button
                type="button"
                className="app-icon-btn"
                onClick={close}
                aria-label="关闭全屏观察窗"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </header>
            <div className="app-obs-modal-body">{children}</div>
          </section>
        </div>
      ) : null}
    </InsideObservationCaseContext.Provider>
  );
}
