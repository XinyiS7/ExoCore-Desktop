import { useCallback, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { MoreMenu, PrimaryNavigation } from './PrimaryNavigation';
import { NotificationRuntime } from '../features/notifications/NotificationRuntime';
import '../features/notifications/notifications.css';

const DETAIL_PATH = /^\/chat\/\d+$|^\/agents\/[1-9]\d*$|^\/projects\/[1-9]\d*$|^\/account$|^\/settings(?:\/.*)?$/;

export const SIDEBAR_COLLAPSED_STORAGE_KEY = 'exocore:v4:sidebar-collapsed';

function readSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeSidebarCollapsed(collapsed: boolean): void {
  try {
    window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, collapsed ? '1' : '0');
  } catch {
    // Storage unavailable (private mode / quota); keep in-memory state only.
  }
}

/**
 * Responsive App Shell (D1 = D-A + M1 + X1 + C1, #73 collapsible desktop rail):
 * - desktop: left sidebar (expandable 216px / collapsed 56px icon rail, remembered
 *   per device in localStorage) with the canonical navigation + avatar More;
 * - mobile: bottom bar projecting the same navigation data (unaffected by collapse);
 * - C1: entering canonical /chat/:conversationId hides the bottom bar so the
 *   message area receives full usable height (Roadmap exit gate);
 * - P2A: syntactically valid /agents/:presetId is a focused L2 Profile shell
 *   — the bottom bar is hidden without waiting for detail success; invalid
 *   IDs and the L1 Hub keep it visible;
 * - P2B: syntactically valid /projects/:projectId is a focused L2 Project
 *   Detail shell under the same policy (D8); invalid IDs and the L1 Hub keep
 *   the bottom bar visible;
 * - every page owns exactly one scroll container (no nested scroll traps).
 */
export function AppShell() {
  const { pathname } = useLocation();
  const isDetail = DETAIL_PATH.test(pathname);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(readSidebarCollapsed);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      writeSidebarCollapsed(next);
      return next;
    });
  }, []);

  return (
    <NotificationRuntime>
      <div className="app-shell">
        <aside
          className={`app-sidebar${sidebarCollapsed ? ' app-sidebar--collapsed' : ''}`}
          data-collapsed={sidebarCollapsed ? 'true' : 'false'}
        >
          <div className="app-sidebar-head">
            {!sidebarCollapsed ? (
              <div className="app-brand">
                <span className="app-brand-mark" aria-hidden="true" />
                <span className="app-brand-name">ExoCore V4</span>
              </div>
            ) : null}
            <button
              type="button"
              className="app-sidebar-toggle"
              onClick={toggleSidebar}
              aria-label={sidebarCollapsed ? '展开侧边栏' : '收起侧边栏'}
              title={sidebarCollapsed ? '展开侧边栏' : '收起侧边栏'}
              aria-expanded={!sidebarCollapsed}
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen size={18} aria-hidden="true" />
              ) : (
                <PanelLeftClose size={16} aria-hidden="true" />
              )}
            </button>
          </div>
          <PrimaryNavigation variant="sidebar" collapsed={sidebarCollapsed} />
          <MoreMenu className="app-more--sidebar" />
        </aside>

        <div className={`app-main${isDetail ? '' : ' app-main--bb'}`}>
          <Outlet />
        </div>

        {!isDetail ? (
          <nav className="app-bottombar" aria-label="主导航">
            <PrimaryNavigation variant="bottom" />
          </nav>
        ) : null}
      </div>
    </NotificationRuntime>
  );
}
