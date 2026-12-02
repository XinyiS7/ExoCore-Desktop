import { Home, MessageSquare, Waves, type LucideIcon } from 'lucide-react';

/**
 * One canonical IA definition. Desktop sidebar and mobile bottom bar are
 * projections of this data: Chat | Home | River.
 * Non-component module so component files keep react-refresh purity.
 */
export interface NavItem {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Route for enabled entries; disabled entries must not pretend to have pages. */
  to?: string;
  enabled: boolean;
  /** Human-readable availability window, shown on the chip. */
  phase?: string;
}

export const NAV_ITEMS: NavItem[] = [
  { id: 'chat', label: 'Chat', icon: MessageSquare, to: '/', enabled: true },
  { id: 'home', label: 'Home', icon: Home, to: '/home', enabled: true },
  { id: 'river', label: 'River', icon: Waves, to: '/river', enabled: true },
];

export const isChatActive = (pathname: string) =>
  pathname === '/' || /^\/chat(?:\/|$)/.test(pathname);

export const isHomeActive = (pathname: string) =>
  /^\/home(?:\/|$)/.test(pathname) ||
  /^\/agents(?:\/|$)/.test(pathname) ||
  /^\/projects(?:\/|$)/.test(pathname) ||
  /^\/library(?:\/|$)/.test(pathname);

export const isRiverActive = (pathname: string) => /^\/river(?:\/|$)/.test(pathname);

/** P4: Library is Collection only; item detail stays under its active state. */
export const isLibraryActive = (pathname: string) => /^\/library(?:\/|$)/.test(pathname);
