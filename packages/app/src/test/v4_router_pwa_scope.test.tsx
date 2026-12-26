import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { APP_ROUTES, resolveRouterBasename } from '../app/router';
import { AppearanceProvider } from '../app/AppearanceProvider';
import { isChatActive, isHomeActive, isRiverActive } from '../shell/navigation';
import { installFetch, jsonResponse, unmockFetch } from './helpers';
import { inlineState } from './inlineStateFixture';

const PRESET_ECKI = {
  id: 5,
  name: 'Ecki',
  description: 'fast',
  agent_type: 'standard',
  default_model: 'deepseek-v4-flash',
  system_prompt: null,
  is_visible: true,
};

const CONV_7 = {
  id: 7,
  name: 'PWA Scope 会话',
  created_at: '2026-12-01T10:00:00Z',
  frozen_project_ids: [],
  project: 0,
  project_name: null,
  agent_type: 'standard',
  agent_preset_id: 5,
  last_message_at: '2026-12-01T12:00:00Z',
  thinking_level: 'auto',
  memory_injection_enabled: null,
  is_prime: false,
  inline_state: inlineState(),
};

function installScopeTestRoutes() {
  installFetch(
    [
      { test: '/api/agents/presets/', handler: () => jsonResponse([PRESET_ECKI]) },
      { test: '/api/agents/conversations/', handler: () => jsonResponse([CONV_7]) },
      { test: '/api/agents/conversations/7/', handler: () => jsonResponse(CONV_7) },
      {
        test: /^\/api\/agents\/chat\/7\/$/,
        handler: () => jsonResponse({ messages: [], total_count: 0, has_more: false }),
      },
      { test: '/api/chronicle/timeline/', handler: () => jsonResponse({ items: [], next_cursor: null }) },
      { test: '/api/chronicle/tags/', handler: () => jsonResponse([]) },
      { test: '/api/tasks/', handler: () => jsonResponse([]) },
    ],
    () => jsonResponse([]),
  );
}

function renderProductionRouter(initialEntries: string[]) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(APP_ROUTES, {
    basename: resolveRouterBasename('/app/'),
    initialEntries,
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <AppearanceProvider>
        <RouterProvider router={router} />
      </AppearanceProvider>
    </QueryClientProvider>,
  );
  return { router, ...view };
}

afterEach(() => {
  unmockFetch();
});

describe('V4 routing & PWA /app/ scope invariant', () => {
  it('preserves trailing slash in router basename for /app/ and keeps dev / intact', () => {
    expect(resolveRouterBasename('/app/')).toBe('/app/');
    expect(resolveRouterBasename('/')).toBe('/');
    expect(resolveRouterBasename('')).toBe('/');
    expect(resolveRouterBasename(undefined)).toBe('/');
  });

  it('keeps PWA start_url and scope strictly scoped to /app/ in vite.config.ts', () => {
    const viteConfig = readFileSync(resolve(process.cwd(), 'vite.config.ts'), 'utf8');
    expect(viteConfig).toMatch(/start_url:\s*'\/app\/'/);
    expect(viteConfig).toMatch(/scope:\s*'\/app\/'/);
  });

  it('computes active navigation states cleanly for /, /chat, /chat/:id, and /river', () => {
    expect(isHomeActive('/')).toBe(true);
    expect(isChatActive('/')).toBe(false);
    expect(isRiverActive('/')).toBe(false);

    expect(isChatActive('/chat')).toBe(true);
    expect(isChatActive('/chat/7')).toBe(true);
    expect(isHomeActive('/chat')).toBe(false);
    expect(isHomeActive('/chat/7')).toBe(false);

    expect(isRiverActive('/river')).toBe(true);
    expect(isHomeActive('/river')).toBe(false);
    expect(isChatActive('/river')).toBe(false);
  });

  it('stays inside /app/ scope across Home, Chat List, Conversation detail, River, and back again without trailing slashes on sub-routes', async () => {
    installScopeTestRoutes();
    const { router } = renderProductionRouter(['/app/']);

    // 1. /app/ → Home
    await screen.findByRole('list', { name: '快捷空间入口' });
    expect(router.state.location.pathname).toBe('/app/');
    expect(router.state.location.pathname.startsWith('/app/')).toBe(true);

    const navOnHome = await screen.findByRole('navigation', { name: '主导航' });
    expect(within(navOnHome).getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/app/');
    expect(within(navOnHome).getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
    expect(within(navOnHome).getByRole('link', { name: 'Chat' })).toHaveAttribute('href', '/app/chat');
    expect(within(navOnHome).getByRole('link', { name: 'River' })).toHaveAttribute('href', '/app/river');

    // 2. Navigate to /app/chat → Chat List (no trailing slash, inside /app/ scope)
    fireEvent.click(within(navOnHome).getByRole('link', { name: 'Chat' }));
    await screen.findByRole('list', { name: '最近会话' });
    expect(router.state.location.pathname).toBe('/app/chat');
    expect(router.state.location.pathname.startsWith('/app/')).toBe(true);
    expect(router.state.location.pathname.endsWith('/')).toBe(false);

    const navOnChat = screen.getByRole('navigation', { name: '主导航' });
    expect(within(navOnChat).getByRole('link', { name: 'Chat' })).toHaveAttribute('aria-current', 'page');
    expect(within(navOnChat).getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current');

    // 3. Open conversation detail → /app/chat/7 (no trailing slash, back returns to /app/chat)
    fireEvent.click(await screen.findByRole('link', { name: /PWA Scope 会话/ }));
    await screen.findByRole('heading', { level: 1, name: 'PWA Scope 会话' });
    expect(router.state.location.pathname).toBe('/app/chat/7');
    expect(router.state.location.pathname.startsWith('/app/')).toBe(true);
    expect(router.state.location.pathname.endsWith('/')).toBe(false);

    const backToChat = screen.getByRole('link', { name: '返回 Chat Home' });
    expect(backToChat).toHaveAttribute('href', '/app/chat');
    fireEvent.click(backToChat);
    await screen.findByRole('list', { name: '最近会话' });
    expect(router.state.location.pathname).toBe('/app/chat');

    // 4. Navigate to /app/river → River (no trailing slash, inside /app/ scope)
    const navBeforeRiver = screen.getByRole('navigation', { name: '主导航' });
    fireEvent.click(within(navBeforeRiver).getByRole('link', { name: 'River' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/app/river'));
    expect(router.state.location.pathname.startsWith('/app/')).toBe(true);
    expect(router.state.location.pathname.endsWith('/')).toBe(false);
    expect(within(screen.getByRole('navigation', { name: '主导航' })).getByRole('link', { name: 'River' })).toHaveAttribute(
      'aria-current',
      'page',
    );

    // 5. Navigate back to Home → /app/ (MUST keep trailing slash so PWA never drops to /app)
    fireEvent.click(within(screen.getByRole('navigation', { name: '主导航' })).getByRole('link', { name: 'Home' }));
    await screen.findByRole('list', { name: '快捷空间入口' });
    expect(router.state.location.pathname).toBe('/app/');
    expect(router.state.location.pathname.startsWith('/app/')).toBe(true);

    // 6. Entering conversation from Home returns cleanly to /app/
    const homeRecent = await screen.findByRole('list', { name: '最近四个活跃会话' });
    fireEvent.click(within(homeRecent).getByRole('link', { name: /PWA Scope 会话/ }));
    await screen.findByRole('heading', { level: 1, name: 'PWA Scope 会话' });
    expect(router.state.location.pathname).toBe('/app/chat/7');

    const backToHome = screen.getByRole('link', { name: '返回 Home' });
    expect(backToHome).toHaveAttribute('href', '/app/');
    fireEvent.click(backToHome);
    await screen.findByRole('list', { name: '快捷空间入口' });
    expect(router.state.location.pathname).toBe('/app/');
  });

  it('redirects legacy /app/home to /app/ while preserving trailing slash inside PWA scope', async () => {
    installScopeTestRoutes();
    const { router } = renderProductionRouter(['/app/home']);

    await screen.findByRole('list', { name: '快捷空间入口' });
    expect(router.state.location.pathname).toBe('/app/');
    expect(router.state.location.pathname.startsWith('/app/')).toBe(true);
  });
});
