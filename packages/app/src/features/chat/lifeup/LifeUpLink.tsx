import {
  useState,
  useSyncExternalStore,
  type AnchorHTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { Check, RotateCw } from 'lucide-react';
import { formatDateTime } from '../time';
import {
  buildLifeUpClaimKey,
  getLifeUpClaim,
  recordLifeUpClaim,
  subscribeLifeUpClaims,
} from './lifeupLinks';
import './lifeup.css';

export interface LifeUpLinkProps {
  href: string;
  children: ReactNode;
  messageId?: number;
  scope?: string;
  occurrence: number;
  pending?: boolean;
  anchorProps?: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'children'>;
}

function isPrimaryActivation(e: MouseEvent<HTMLAnchorElement>): boolean {
  return !e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

export function LifeUpLink({
  href,
  children,
  messageId,
  scope = '',
  occurrence,
  pending = false,
  anchorProps,
}: LifeUpLinkProps) {
  const claimKey =
    messageId !== undefined ? buildLifeUpClaimKey(messageId, href, occurrence, scope) : null;

  const claimedAt = useSyncExternalStore(
    subscribeLifeUpClaims,
    () => (claimKey !== null ? getLifeUpClaim(claimKey) : null),
    () => null,
  );

  const [confirmingKey, setConfirmingKey] = useState<string | null>(null);
  const confirming = claimKey !== null && confirmingKey === claimKey;

  if (pending && claimKey === null) {
    return (
      <span className="app-lifeup app-lifeup--pending" data-lifeup-state="pending">
        <span className="app-lifeup-label">{children}</span>
        <span className="app-lifeup-hint">回复完成后可领取</span>
      </span>
    );
  }

  if (claimKey === null) {
    return (
      <a href={href} {...anchorProps}>
        {children}
      </a>
    );
  }

  if (claimedAt === null) {
    const handleClaimClick = (e: MouseEvent<HTMLAnchorElement>) => {
      anchorProps?.onClick?.(e);
      if (isPrimaryActivation(e)) {
        recordLifeUpClaim(claimKey);
      }
    };
    return (
      <a {...anchorProps} href={href} data-lifeup-state="unclaimed" onClick={handleClaimClick}>
        {children}
      </a>
    );
  }

  const claimedTime = formatDateTime(claimedAt);
  const metaText = claimedTime ? `已领取 · ${claimedTime}` : '已领取';

  const handleConfirmReopen = (e: MouseEvent<HTMLAnchorElement>) => {
    if (isPrimaryActivation(e)) {
      recordLifeUpClaim(claimKey);
      setConfirmingKey(null);
    }
  };

  return (
    <span className="app-lifeup app-lifeup--claimed" data-lifeup-state="claimed">
      <span className="app-lifeup-claimed-main">
        <Check size={12} className="app-lifeup-check" aria-hidden="true" />
        <span className="app-lifeup-claimed-text">{children}</span>
        <span className="app-lifeup-meta">{metaText}</span>
      </span>
      {!confirming ? (
        <button
          type="button"
          className="app-lifeup-reopen-btn"
          onClick={() => setConfirmingKey(claimKey)}
          title="若刚才未成功打开人升，可确认后重新触发"
          aria-label="重新打开人升链接"
        >
          <RotateCw size={11} aria-hidden="true" />
          <span>重新打开</span>
        </button>
      ) : (
        <span className="app-lifeup-confirm" role="group" aria-label="确认重新打开人升链接">
          <span className="app-lifeup-confirm-prompt">重新打开？</span>
          <a href={href} className="app-lifeup-confirm-open" onClick={handleConfirmReopen}>
            打开
          </a>
          <button
            type="button"
            className="app-lifeup-confirm-cancel"
            onClick={() => setConfirmingKey(null)}
          >
            取消
          </button>
        </span>
      )}
    </span>
  );
}
