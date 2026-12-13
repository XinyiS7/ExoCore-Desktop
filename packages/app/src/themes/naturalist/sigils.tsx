import { useId } from 'react';
import type { ThemeSlotIconProps } from '../types';

export function NewChatStarSigil({ size = 24, className }: ThemeSlotIconProps) {
  const filterId = useId();
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 36 36"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <filter id={filterId} x="-15%" y="-15%" width="130%" height="130%">
          <feTurbulence type="fractalNoise" baseFrequency="0.11" numOctaves="2" seed="9" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="0.95" xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </defs>
      <g filter={`url(#${filterId})`}>
        {/* Four primary cardinal star rays */}
        <path
          d="M18 3.2 L19.8 14.8 L32.8 18 L19.8 21.2 L18 32.8 L16.2 21.2 L3.2 18 L16.2 14.8 Z"
          strokeWidth="1.2"
          fill="currentColor"
          fillOpacity="0.06"
        />
        {/* Four secondary diagonal rays (8-point octagram) */}
        <path
          d="M8.6 8.6 L16.3 15.1 M27.4 8.6 L19.7 15.1 M27.4 27.4 L19.7 20.9 M8.6 27.4 L16.3 20.9"
          strokeWidth="1.15"
        />
        <circle cx="18" cy="18" r="1.5" fill="currentColor" stroke="none" />
      </g>
    </svg>
  );
}

export function BackArrow45Sigil({ size = 22, className }: ThemeSlotIconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 40 40"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <line x1="31.5" y1="31.5" x2="9.2" y2="9.2" strokeWidth="1.45" />
      <path d="M9.2 9.2 C13.5 10.6 18.2 10.5 22.8 8.8 C19.4 11.4 17.5 13.2 16.5 14.4" strokeWidth="1.25" />
      <path d="M9.2 9.2 C10.6 13.5 10.5 18.2 8.8 22.8 C11.4 19.4 13.2 17.5 14.4 16.5" strokeWidth="1.25" />
      <circle cx="15.4" cy="15.4" r="1.2" fill="currentColor" stroke="none" />
      <path d="M23.5 26.7 L26.7 23.5" strokeWidth="1" />
      <path d="M31.5 31.5 C29.2 31.6 27.6 32.6 26.8 34.1" strokeWidth="1.1" />
      <path d="M31.5 31.5 C31.6 29.2 32.6 27.6 34.1 26.8" strokeWidth="1.1" />
      <circle cx="32.2" cy="32.2" r="1.25" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function ProjectPapersSigil({ size = 22, className }: ThemeSlotIconProps) {
  const filterId = useId();
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 40 40"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <filter id={filterId} x="-15%" y="-15%" width="130%" height="130%">
          <feTurbulence type="fractalNoise" baseFrequency="0.09" numOctaves="2" seed="11" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="1.05" xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </defs>
      <g filter={`url(#${filterId})`}>
        <path d="M8.5 16.5 H23.5 V31.5" strokeWidth="1.25" opacity="0.92" />
        <path d="M12 12.2 H27.8 V28" strokeWidth="1.1" opacity="0.74" />
        <path d="M16 8.2 H31.8 V24" strokeWidth="0.95" opacity="0.54" />
      </g>
    </svg>
  );
}

export function MinimapSigil({ size = 18, className }: ThemeSlotIconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.18"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M3.5 6 L9 4.5 L15 6 L20.5 4.5 V18 L15 19.5 L9 18 L3.5 19.5 Z" />
      <line x1="9" y1="4.5" x2="9" y2="18" />
      <line x1="15" y1="6" x2="15" y2="19.5" />
      <line x1="5.5" y1="12" x2="18.5" y2="12" strokeDasharray="2 2" strokeWidth="0.9" />
      <rect x="11.1" y="11.1" width="1.8" height="1.8" transform="rotate(45 12 12)" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function SettingGearSigil({ size = 18, className }: ThemeSlotIconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.18"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="3.1" />
      <circle cx="12" cy="12" r="6.3" strokeWidth="0.95" />
      <path
        d="M12 3.1 V5.5 M12 18.5 V20.9 M3.1 12 H5.5 M18.5 12 H20.9 M5.7 5.7 L7.4 7.4 M16.6 16.6 L18.3 18.3 M18.3 5.7 L16.6 7.4 M7.4 16.6 L5.7 18.3"
        strokeWidth="1.25"
      />
      <circle cx="12" cy="12" r="1.05" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function SessionPromptSigil({ size = 18, className }: ThemeSlotIconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.18"
      strokeLinecap="round"
      className={className}
      aria-hidden="true"
    >
      <line x1="5.8" y1="5.4" x2="5.8" y2="18.6" />
      <rect x="4.4" y="10.6" width="2.8" height="2.8" transform="rotate(45 5.8 12)" fill="currentColor" stroke="none" />
      <line x1="9.6" y1="7.6" x2="18.8" y2="7.6" />
      <line x1="9.6" y1="12" x2="18.8" y2="12" />
      <line x1="9.6" y1="16.4" x2="15.6" y2="16.4" />
    </svg>
  );
}

export function StampRingSigil({ size = 28, className }: ThemeSlotIconProps) {
  const filterId = useId();
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 32 32"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <filter id={filterId} x="-18%" y="-18%" width="136%" height="136%">
          <feTurbulence type="fractalNoise" baseFrequency="0.18" numOctaves="2" seed="5" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="1.35" xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </defs>
      <g filter={`url(#${filterId})`}>
        <path d="M16 2.5 A13.5 13.5 0 1 1 13.4 2.75" strokeWidth="1.65" strokeLinecap="round" opacity="0.82" />
        <circle cx="16" cy="16" r="11.1" strokeWidth="0.65" strokeDasharray="18 4 9 3" opacity="0.55" />
      </g>
    </svg>
  );
}

export function AttachClipSigil({ size = 18, className }: ThemeSlotIconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M16.8 8.2 L9.5 15.5 A2.4 2.4 0 0 1 6.1 12.1 L14.1 4.1 A4.1 4.1 0 0 1 19.9 9.9 L11.4 18.4 A5.6 5.6 0 0 1 3.5 10.5 L10.7 3.3" />
    </svg>
  );
}

export function SendNibSigil({ size = 18, className }: ThemeSlotIconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinejoin="miter"
      className={className}
      aria-hidden="true"
    >
      <path d="M12 2.8 L17.6 13.4 L15.1 18.5 H8.9 L6.4 13.4 Z" />
      <line x1="12" y1="2.8" x2="12" y2="11.8" />
      <circle cx="12" cy="13.1" r="1.4" />
      <rect x="8.6" y="18.5" width="6.8" height="2.6" />
    </svg>
  );
}

export function StopSquareSigil({ size = 16, className }: ThemeSlotIconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.25"
      className={className}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <rect x="8.8" y="8.8" width="6.4" height="6.4" />
    </svg>
  );
}

export function FolioExpandSigil({ size = 14, className }: ThemeSlotIconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.15"
      className={className}
      aria-hidden="true"
    >
      <path d="M8 2.2 L13.8 8 L8 13.8 L2.2 8 Z" />
    </svg>
  );
}

export function FolioCollapseSigil({ size = 14, className }: ThemeSlotIconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.15"
      className={className}
      aria-hidden="true"
    >
      <path d="M8 2.2 L13.8 8 L8 13.8 L2.2 8 Z" />
      <path d="M8 5.2 L10.8 8 L8 10.8 L5.2 8 Z" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function CaseExpandSigil({ size = 16, className }: ThemeSlotIconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <polyline points="4.5 9.5 4.5 4.5 9.5 4.5" />
      <line x1="4.5" y1="4.5" x2="10" y2="10" />
      <polyline points="19.5 14.5 19.5 19.5 14.5 19.5" />
      <line x1="19.5" y1="19.5" x2="14" y2="14" />
      <path
        d="M17.2 4.2 L17.8 6.2 L19.8 6.8 L17.8 7.4 L17.2 9.4 L16.6 7.4 L14.6 6.8 L16.6 6.2 Z"
        fill="currentColor"
        stroke="none"
      />
    </svg>
  );
}

export function PinScrollSigil({ size = 14, className }: ThemeSlotIconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 20 14"
      width={size}
      height={Math.round((size * 14) / 20)}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.1"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="2" y="2.5" width="16" height="9" rx="3" />
      <path d="M5 2.5 V11.5 M15 2.5 V11.5" opacity="0.7" />
      <line x1="9.2" y1="2.5" x2="9.2" y2="11.5" strokeWidth="1.35" />
      <circle cx="10.8" cy="7" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function TaxonPencilUnderline({ className }: { className?: string }) {
  const filterId = useId();
  const upperGradId = useId();
  const lowerGradId = useId();
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 180 12"
      width="150"
      height="10"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <filter id={filterId} x="-6%" y="-35%" width="112%" height="170%">
          <feTurbulence type="fractalNoise" baseFrequency="0.065 0.14" numOctaves="2" seed="7" result="noise" />
          <feDisplacementMap in="SourceGraphic" in2="noise" scale="1.2" xChannelSelector="R" yChannelSelector="G" />
        </filter>
        <linearGradient id={upperGradId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#584E41" stopOpacity="0" />
          <stop offset="14%" stopColor="#584E41" stopOpacity="0.72" />
          <stop offset="52%" stopColor="#4A4136" stopOpacity="0.92" />
          <stop offset="86%" stopColor="#584E41" stopOpacity="0.65" />
          <stop offset="100%" stopColor="#584E41" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={lowerGradId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#685E4F" stopOpacity="0" />
          <stop offset="18%" stopColor="#685E4F" stopOpacity="0.58" />
          <stop offset="56%" stopColor="#5A5043" stopOpacity="0.78" />
          <stop offset="88%" stopColor="#685E4F" stopOpacity="0.48" />
          <stop offset="100%" stopColor="#685E4F" stopOpacity="0" />
        </linearGradient>
      </defs>
      <g filter={`url(#${filterId})`}>
        <path
          d="M 2 4.6 Q 48 3.2, 96 4.4 T 178 4.1"
          stroke={`url(#${upperGradId})`}
          strokeWidth="1.25"
          strokeLinecap="round"
        />
        <path
          d="M 18 8.9 Q 66 7.8, 114 8.7 T 162 8.2"
          stroke={`url(#${lowerGradId})`}
          strokeWidth="0.92"
          strokeLinecap="round"
        />
      </g>
    </svg>
  );
}
