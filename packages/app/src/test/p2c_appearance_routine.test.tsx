import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import {
  jsonResponse,
  MockRoute,
  renderApp,
} from './helpers';
import { V4_GBOARD_FALLBACK, withGboardFontFallback } from '../app/fontFallback';

describe('Phase 2C CP C-2 — Settings Shell, Appearance, Routine & Notifications', () => {
  const originalFetch = globalThis.fetch;
  let fetchMock: ReturnType<typeof vi.fn>;
  let activeRoutes: MockRoute[] = [];

  const defaultPresets = [
    {
      id: 1,
      name: 'Alessandro',
      description: 'G045 助手',
      agent_type: 'g045',
      default_model: 'deepseek-v4-pro',
      system_prompt: 'System prompt 1',
      is_visible: true,
    },
    {
      id: 2,
      name: 'Alicia',
      description: '用户预设',
      agent_type: 'user',
      default_model: 'Human',
      system_prompt: '',
      is_visible: true,
    },
    {
      id: 4,
      name: 'Archived Task Chat',
      description: '历史任务',
      agent_type: 'standard',
      default_model: 'deepseek-v4-flash',
      system_prompt: '',
      is_visible: true,
    },
    {
      id: 5,
      name: 'Ecki',
      description: '标准代理',
      agent_type: 'standard',
      default_model: 'gemini-2.5-flash',
      system_prompt: '',
      is_visible: true,
    },
  ];

  const defaultConfig = {
    maintenance_preset_ids: [1],
    deep_maintenance_preset_ids: [1],
    active_start: '09:00',
    active_end: '22:00',
    deep_maintenance_weekday: 0, // 周一 (0=Mon … 6=Sun)
    deep_maintenance_hour: 3,
  };

  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('data-font-system');
    document.documentElement.removeAttribute('data-font-message');
    document.documentElement.removeAttribute('data-font-code');
    document.documentElement.style.removeProperty('--exo-font-scale');

    // Remove any leftover meta theme-color tag and recreate standard one
    const existingMeta = document.querySelector('meta[name="theme-color"]');
    if (existingMeta) existingMeta.remove();
    const meta = document.createElement('meta');
    meta.setAttribute('name', 'theme-color');
    meta.setAttribute('content', '#0a0a0c');
    document.head.appendChild(meta);

    activeRoutes = [
      {
        test: '/api/agents/presets/',
        handler: () => jsonResponse(defaultPresets),
      },
      {
        test: '/api/core/config/',
        method: 'GET',
        handler: () => jsonResponse(defaultConfig),
      },
    ];

    fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url,
        'http://localhost',
      );
      const method = (init?.method ?? 'GET').toUpperCase();

      for (const r of activeRoutes) {
        const matchesPath =
          typeof r.test === 'string'
            ? url.pathname === r.test
            : r.test.test(url.pathname);
        const matchesMethod = !r.method || r.method.toUpperCase() === method;
        if (matchesPath && matchesMethod) {
          return r.handler(url, init);
        }
      }
      return jsonResponse({ error: `Not found: ${method} ${url.pathname}` }, 404);
    });

    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  // ── 1. Settings Layout & Navigation ──────────────────────────────────────────
  describe('Settings Layout & Shell Navigation', () => {
    it('renders Settings rail and only activates C-2 sections (Appearance, Routine, Notifications)', async () => {
      renderApp(['/settings/appearance']);

      // Desktop rail links
      const rail = screen.getByRole('navigation', { name: '设置分区导航' });
      expect(rail).toBeInTheDocument();

      const appearanceLink = within(rail).getByRole('link', { name: /外观与体验/i });
      const routineLink = within(rail).getByRole('link', { name: /后台例行/i });
      const notificationsLink = within(rail).getByRole('link', { name: /通知设置/i });

      expect(appearanceLink).toHaveAttribute('href', '/settings/appearance');
      expect(routineLink).toHaveAttribute('href', '/settings/routine');
      expect(notificationsLink).toHaveAttribute('href', '/settings/notifications');

      // Active C-3 & C-4 sections exist in rail
      expect(within(rail).getByRole('link', { name: /密钥与通道/i })).toHaveAttribute('href', '/settings/keys');
      expect(within(rail).getByRole('link', { name: /模型与运行线路/i })).toHaveAttribute('href', '/settings/models');
      expect(within(rail).getByRole('link', { name: /MCP 与工具抽屉/i })).toHaveAttribute('href', '/settings/mcp');
    });

    it('navigates between sections using desktop rail and mobile tabs', async () => {
      renderApp(['/settings/appearance']);

      expect(await screen.findByRole('heading', { name: '外观与体验' })).toBeInTheDocument();

      const rail = screen.getByRole('navigation', { name: '设置分区导航' });

      // Click routine link
      const routineLink = within(rail).getByRole('link', { name: /后台例行/i });
      fireEvent.click(routineLink);

      expect(await screen.findByRole('heading', { name: '后台例行' })).toBeInTheDocument();

      // Click notifications link
      const notifLink = within(rail).getByRole('link', { name: /通知设置/i });
      fireEvent.click(notifLink);

      expect(await screen.findByRole('heading', { name: '通知设置' })).toBeInTheDocument();
    });

    it('hides mobile bottom bar on /settings routes and provides back button to Chat', async () => {
      renderApp(['/settings/routine']);

      expect(await screen.findByRole('heading', { name: '后台例行' })).toBeInTheDocument();

      // Mobile bottom bar is hidden on /settings
      expect(screen.queryByRole('navigation', { name: '主导航' })).toBeNull();

      // Topbar provides back button to Chat
      const backBtn = screen.getByRole('link', { name: '返回聊天' });
      expect(backBtn).toBeInTheDocument();
      expect(backBtn).toHaveAttribute('href', '/chat');
    });

    it('falls back to 404 for unconstructed settings routes', async () => {
      renderApp(['/settings/nonexistent']);

      expect(await screen.findByText('页面不存在')).toBeInTheDocument();
    });

    it('gives bare canonical /settings an honest not-found document title without masquerading as valid section', async () => {
      renderApp(['/settings']);

      await waitFor(() => {
        expect(document.title).toBe('页面不存在 · ExoCore V4');
      });
      // Settings rail is mounted
      expect(screen.getByRole('navigation', { name: '设置分区导航' })).toBeInTheDocument();
      // Content container is empty, not a fake landing page or unreleased section
      const content = document.querySelector('.settings-content');
      expect(content).toBeEmptyDOMElement();
    });

    it('activates Notifications in MoreMenu and navigates directly to /settings/notifications', async () => {
      renderApp(['/']);

      // Open MoreMenu
      const moreBtn = screen.getAllByRole('button', { name: '更多菜单' })[0];
      fireEvent.click(moreBtn);

      const notifItem = screen.getByRole('menuitem', { name: /通知/i });
      expect(notifItem.tagName.toLowerCase()).toBe('a');
      expect(notifItem).toHaveAttribute('href', '/settings/notifications');

      // Click notification item navigates to /settings/notifications
      fireEvent.click(notifItem);

      expect(await screen.findByRole('heading', { name: '通知设置' })).toBeInTheDocument();
      expect(screen.queryByRole('menu')).toBeNull();
    });
  });

  // ── 2. Appearance Panel & Provider (Theme, Font, Scale) ─────────────────────
  describe('Appearance Panel & Provider', () => {
    it('toggles dark and light themes, sets data-theme, and updates meta theme-color to V4 bg', async () => {
      renderApp(['/settings/appearance']);

      expect(await screen.findByRole('heading', { name: '外观与体验' })).toBeInTheDocument();

      const darkRadio = screen.getByRole('radio', { name: /深色模式/i });
      const lightRadio = screen.getByRole('radio', { name: /浅色模式/i });

      // Default is dark
      expect(darkRadio).toHaveAttribute('aria-checked', 'true');
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
      const meta = document.querySelector('meta[name="theme-color"]');
      expect(meta?.getAttribute('content')).toBe('#0a0a0c');

      // Switch to light
      fireEvent.click(lightRadio);
      expect(lightRadio).toHaveAttribute('aria-checked', 'true');
      expect(document.documentElement.getAttribute('data-theme')).toBe('light');
      expect(localStorage.getItem('exo_theme')).toBe('light');
      // V4 light theme background is #f8f9fb (never V3 #050505)
      expect(meta?.getAttribute('content')).toBe('#f8f9fb');

      // Switch back to dark
      fireEvent.click(darkRadio);
      expect(darkRadio).toHaveAttribute('aria-checked', 'true');
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
      expect(localStorage.getItem('exo_theme')).toBe('dark');
      expect(meta?.getAttribute('content')).toBe('#0a0a0c');
    });

    it('configures system, message, and code fonts independently', async () => {
      renderApp(['/settings/appearance']);

      expect(await screen.findByRole('heading', { name: '外观与体验' })).toBeInTheDocument();

      // System font switch to wenkai
      const sysGroup = screen.getByRole('radiogroup', { name: '系统界面字体' });
      const wenkaiSys = within(sysGroup).getByRole('radio', { name: /霞鹜文楷/i });
      fireEvent.click(wenkaiSys);

      expect(localStorage.getItem('exo_font_system')).toBe('wenkai');
      expect(document.documentElement.getAttribute('data-font-system')).toBe('wenkai');

      // Message font switch to maple (Maple Mono)
      const msgGroup = screen.getByRole('radiogroup', { name: '会话正文字体' });
      const mapleMsg = within(msgGroup).getByRole('radio', { name: /Maple Mono/i });
      fireEvent.click(mapleMsg);

      expect(localStorage.getItem('exo_font_message')).toBe('maple');
      expect(document.documentElement.getAttribute('data-font-message')).toBe('maple');

      // Code font switch to sarasa
      const codeGroup = screen.getByRole('radiogroup', { name: '代码与标记字体' });
      const sarasaCode = within(codeGroup).getByRole('radio', { name: /Sarasa Gothic Mono/i });
      fireEvent.click(sarasaCode);

      expect(localStorage.getItem('exo_font_code')).toBe('sarasa');
      expect(document.documentElement.getAttribute('data-font-code')).toBe('sarasa');
    });

    it('adjusts font scale via slider and preset chips (80% to 150%) and sets --exo-font-scale', async () => {
      renderApp(['/settings/appearance']);

      expect(await screen.findByRole('heading', { name: '外观与体验' })).toBeInTheDocument();

      const slider = screen.getByRole('slider', { name: '文本缩放比例' });
      expect(slider).toHaveAttribute('aria-valuenow', '100');

      // Click preset chip 80%
      const chip80 = screen.getByRole('button', { name: '80%' });
      fireEvent.click(chip80);

      expect(slider).toHaveAttribute('aria-valuenow', '80');
      expect(localStorage.getItem('exo_font_scale')).toBe('80');
      expect(document.documentElement.style.getPropertyValue('--exo-font-scale')).toBe('0.8');

      // Click preset chip 150%
      const chip150 = screen.getByRole('button', { name: '150%' });
      fireEvent.click(chip150);

      expect(slider).toHaveAttribute('aria-valuenow', '150');
      expect(localStorage.getItem('exo_font_scale')).toBe('150');
      expect(document.documentElement.style.getPropertyValue('--exo-font-scale')).toBe('1.5');

      // Slider change to 110%
      fireEvent.change(slider, { target: { value: '110' } });
      expect(slider).toHaveAttribute('aria-valuenow', '110');
      expect(localStorage.getItem('exo_font_scale')).toBe('110');
      expect(document.documentElement.style.getPropertyValue('--exo-font-scale')).toBe('1.1');
    });

    it('renders real-time live preview cards for system, message, and code blocks', async () => {
      renderApp(['/settings/appearance']);

      expect(await screen.findByRole('heading', { name: '外观与体验' })).toBeInTheDocument();
      expect(screen.getByText('系统界面 (System UI)')).toBeInTheDocument();
      expect(screen.getByText('会话正文 (Message Typography)')).toBeInTheDocument();
      expect(screen.getByText('代码语法 (Code & Syntax)')).toBeInTheDocument();
    });

    it('toggles theme packs and sets data-theme-pack attribute', async () => {
      renderApp(['/settings/appearance']);

      expect(await screen.findByRole('heading', { name: '外观与体验' })).toBeInTheDocument();

      const defaultClean = screen.getByRole('radio', { name: /默认白板基准/i });
      const bloodbornePack = screen.getByRole('radio', { name: /血源诅咒/i });

      // Default is 'default' (attribute removed for clean baseline)
      expect(defaultClean).toHaveAttribute('aria-checked', 'true');
      expect(document.documentElement.getAttribute('data-theme-pack')).toBeNull();

      // Switch to Bloodborne theme pack
      fireEvent.click(bloodbornePack);
      expect(bloodbornePack).toHaveAttribute('aria-checked', 'true');
      expect(document.documentElement.getAttribute('data-theme-pack')).toBe('bloodborne');
      expect(localStorage.getItem('exo_theme_pack')).toBe('bloodborne');

      // Switch back to default
      fireEvent.click(defaultClean);
      expect(defaultClean).toHaveAttribute('aria-checked', 'true');
      expect(document.documentElement.getAttribute('data-theme-pack')).toBeNull();
      expect(localStorage.getItem('exo_theme_pack')).toBeNull();
    });

    it('enriches root font CSS variables with Gboard symbol and emoji fallbacks before generic keywords', async () => {
      renderApp(['/settings/appearance']);

      expect(await screen.findByRole('heading', { name: '外观与体验' })).toBeInTheDocument();

      const assertFallbackOrder = (prop: string, primaryFont: string, generic: string) => {
        const value = document.documentElement.style.getPropertyValue(prop);
        expect(value).toContain(V4_GBOARD_FALLBACK);
        const primaryIdx = value.indexOf(primaryFont);
        const kaomojiIdx = value.indexOf("'ExoCore Kaomoji'");
        const symbolsIdx = value.indexOf("'Noto Sans Symbols'");
        const symbols2Idx = value.indexOf("'Noto Sans Symbols 2'");
        const emojiIdx = value.indexOf("'ExoCore Desktop Emoji'");
        const genericIdx = value.lastIndexOf(generic);
        expect(primaryIdx).toBeGreaterThanOrEqual(0);
        expect(kaomojiIdx).toBeGreaterThan(primaryIdx);
        expect(symbolsIdx).toBeGreaterThan(kaomojiIdx);
        expect(symbols2Idx).toBeGreaterThan(symbolsIdx);
        expect(emojiIdx).toBeGreaterThan(symbols2Idx);
        expect(genericIdx).toBeGreaterThan(emojiIdx);
      };

      // Initial defaults: system=sarasa, message=sarasa, code=maple
      assertFallbackOrder('--font-system', 'Sarasa Gothic Mono', 'monospace');
      assertFallbackOrder('--font-message', 'Sarasa Gothic Mono', 'monospace');
      assertFallbackOrder('--font-code', 'Maple Mono', 'monospace');
      assertFallbackOrder('--font-body', 'Sarasa Gothic Mono', 'monospace');

      for (const prop of ['--font-system', '--font-message', '--font-body'] as const) {
        const val = document.documentElement.style.getPropertyValue(prop);
        expect(val.indexOf("'Sarasa Term SC'")).toBeGreaterThan(val.indexOf("'Sarasa Gothic Mono'"));
        expect(val.indexOf("'LXGW WenKai'")).toBeGreaterThan(val.indexOf("'Sarasa Term SC'"));
        expect(val.indexOf(V4_GBOARD_FALLBACK)).toBeGreaterThan(val.indexOf("'Sarasa Term SC'"));
      }

      // Switch system to wenkai (serif generic)
      const sysGroup = screen.getByRole('radiogroup', { name: '系统界面字体' });
      fireEvent.click(within(sysGroup).getByRole('radio', { name: /霞鹜文楷/i }));
      assertFallbackOrder('--font-system', 'LXGW WenKai', 'serif');
      assertFallbackOrder('--font-body', 'LXGW WenKai', 'serif');
      const wenkaiSysVal = document.documentElement.style.getPropertyValue('--font-system');
      expect(wenkaiSysVal.indexOf("'Sarasa Term SC'")).toBeGreaterThan(wenkaiSysVal.indexOf("'Sarasa Gothic Mono'"));
      expect(wenkaiSysVal.indexOf("'Sarasa Gothic Mono'")).toBeGreaterThan(wenkaiSysVal.indexOf("'LXGW WenKai'"));

      // Switch message to maple
      const msgGroup = screen.getByRole('radiogroup', { name: '会话正文字体' });
      fireEvent.click(within(msgGroup).getByRole('radio', { name: /Maple Mono/i }));
      assertFallbackOrder('--font-message', 'Maple Mono', 'monospace');

      // Switch code to sarasa
      const codeGroup = screen.getByRole('radiogroup', { name: '代码与标记字体' });
      fireEvent.click(within(codeGroup).getByRole('radio', { name: /Sarasa Gothic Mono/i }));
      assertFallbackOrder('--font-code', 'Sarasa Gothic Mono', 'monospace');
      const sarasaCodeVal = document.documentElement.style.getPropertyValue('--font-code');
      expect(sarasaCodeVal.indexOf("'Sarasa Term SC'")).toBeGreaterThan(sarasaCodeVal.indexOf("'Sarasa Gothic Mono'"));
      expect(sarasaCodeVal.indexOf("'LXGW WenKai'")).toBeGreaterThan(sarasaCodeVal.indexOf("'Sarasa Term SC'"));
    });

    it('keeps withGboardFontFallback idempotent', () => {
      const sample = "'Sarasa Gothic Mono', 'LXGW WenKai', monospace";
      const once = withGboardFontFallback(sample);
      const twice = withGboardFontFallback(once);
      expect(twice).toBe(once);
      expect(once.match(/ExoCore Desktop Emoji/g)).toHaveLength(1);
      expect(once.match(/Sarasa Term SC/g)).toHaveLength(1);
    });

    it('keeps Noto Sans Symbols free of Latin ranges with normalized metrics and removes Bloodborne fonts', () => {
      const gboardCss = readFileSync(resolve(process.cwd(), 'src/styles/fonts-gboard.css'), 'utf8');
      const bloodborneCss = readFileSync(resolve(process.cwd(), 'src/styles/theme-bloodborne.css'), 'utf8');
      const baseCss = readFileSync(resolve(process.cwd(), 'src/styles/base.css'), 'utf8');
      const indexHtml = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');

      // Symbols faces must never hijack ASCII / Latin-1 / General Punctuation
      expect(gboardCss).not.toContain('U+0000-00FF');
      expect(gboardCss).not.toContain('U+0100-02BA');
      expect(gboardCss).not.toContain('noto-sans-symbols-400-1.woff2');
      expect(gboardCss).not.toContain('noto-sans-symbols-400-2.woff2');
      expect(gboardCss).not.toContain('noto-sans-symbols2-400-4.woff2');
      expect(gboardCss).not.toContain('noto-sans-symbols2-400-5.woff2');

      const symbolFaceBlocks = [...gboardCss.matchAll(/@font-face\s*\{[^}]*font-family:\s*'Noto Sans Symbols(?: 2)?'[^}]*\}/g)];
      expect(symbolFaceBlocks.length).toBeGreaterThan(0);
      for (const [block] of symbolFaceBlocks) {
        expect(block).toContain('ascent-override:');
        expect(block).toContain('descent-override:');
        expect(block).toContain('line-gap-override:');
      }

      // Bloodborne theme pack keeps visual styling without overriding fonts or loading Google Fonts
      expect(bloodborneCss).not.toMatch(/--font-(?:system|message|code)|--v4-font/);
      expect(bloodborneCss).not.toMatch(/TT-黎ミン|Cormorant Garamond|Cinzel/);
      expect(baseCss).not.toMatch(/TT-黎ミン|Cormorant Garamond|Cinzel/);
      expect(indexHtml).not.toContain('fonts.googleapis.com');
    });
  });

  // ── 3. Routine Panel ────────────────────────────────────────────────────────
  describe('Routine Panel', () => {
    it('renders exactly one checkbox for canonical g045 agent and excludes non-g045 presets', async () => {
      renderApp(['/settings/routine']);

      expect(await screen.findByRole('heading', { name: '后台例行' })).toBeInTheDocument();

      // Only Alessandro (g045) should appear
      expect(screen.getByText('Alessandro')).toBeInTheDocument();

      // Alicia (user), Archived Task Chat (standard), and Ecki (standard) must NOT appear in the routine checklist
      expect(screen.queryByText('Alicia')).toBeNull();
      expect(screen.queryByText('Archived Task Chat')).toBeNull();
      expect(screen.queryByText('Ecki')).toBeNull();

      // Alessandro (id=1) is in defaultConfig.maintenance_preset_ids -> checked
      const checkboxes = screen.getAllByRole('checkbox');
      expect(checkboxes).toHaveLength(1);
      expect(checkboxes[0]).toBeChecked();
    });

    it('toggles canonical g045 and saves payload with both arrays identically [] or [1]', async () => {
      let patchBody: unknown = null;
      let currentConfig = { ...defaultConfig };
      activeRoutes = [
        {
          test: '/api/agents/presets/',
          handler: () => jsonResponse(defaultPresets),
        },
        {
          test: '/api/core/config/',
          method: 'GET',
          handler: () => jsonResponse(currentConfig),
        },
        {
          test: '/api/core/config/',
          method: 'PATCH',
          handler: async (_url, init) => {
            patchBody = JSON.parse(init?.body as string);
            currentConfig = {
              ...currentConfig,
              ...(patchBody as Record<string, unknown>),
            };
            return jsonResponse(currentConfig);
          },
        },
      ];

      renderApp(['/settings/routine']);

      expect(await screen.findByRole('heading', { name: '后台例行' })).toBeInTheDocument();

      const checkbox = screen.getByRole('checkbox');
      expect(checkbox).toBeChecked();

      // Uncheck canonical g045
      fireEvent.click(checkbox);
      expect(checkbox).not.toBeChecked();

      // Save
      const saveBtn = screen.getByRole('button', { name: '保存例行配置' });
      fireEvent.click(saveBtn);

      await waitFor(() => {
        expect(screen.getByText('例行任务配置保存成功')).toBeInTheDocument();
      });

      // Both fields must receive the identical empty array []
      expect(patchBody).toEqual({
        maintenance_preset_ids: [],
        deep_maintenance_preset_ids: [],
      });
      // Absolutely no time fields sent in patch
      expect(patchBody).not.toHaveProperty('active_start');
      expect(patchBody).not.toHaveProperty('active_end');

      // Check canonical g045 again
      fireEvent.click(checkbox);
      expect(checkbox).toBeChecked();

      fireEvent.click(saveBtn);

      await waitFor(() => {
        expect(screen.getByText('例行任务配置保存成功')).toBeInTheDocument();
      });

      // Both fields must receive identical [1]
      expect(patchBody).toEqual({
        maintenance_preset_ids: [1],
        deep_maintenance_preset_ids: [1],
      });
    });

    it('preserves selection draft and shows explicit error banner when PATCH fails', async () => {
      activeRoutes.push({
        test: '/api/core/config/',
        method: 'PATCH',
        handler: () => jsonResponse({ error: 'Failed to update config' }, 500),
      });

      renderApp(['/settings/routine']);

      expect(await screen.findByRole('heading', { name: '后台例行' })).toBeInTheDocument();

      const checkbox = screen.getByRole('checkbox');
      expect(checkbox).toBeChecked();

      fireEvent.click(checkbox); // Uncheck id=1
      expect(checkbox).not.toBeChecked();

      const saveBtn = screen.getByRole('button', { name: '保存例行配置' });
      fireEvent.click(saveBtn);

      await waitFor(() => {
        expect(screen.getByRole('alert')).toBeInTheDocument();
      });

      // Draft is preserved: checkbox remains unchecked
      expect(checkbox).not.toBeChecked();
    });

    it('renders honest empty state and zero checkboxes/save when zero g045 presets exist', async () => {
      activeRoutes = [
        {
          test: '/api/agents/presets/',
          handler: () =>
            jsonResponse([
              { id: 2, name: 'Alicia', agent_type: 'user', is_visible: true },
              { id: 5, name: 'Ecki', agent_type: 'standard', is_visible: true },
            ]),
        },
        {
          test: '/api/core/config/',
          handler: () => jsonResponse(defaultConfig),
        },
      ];

      renderApp(['/settings/routine']);

      expect(await screen.findByRole('heading', { name: '后台例行' })).toBeInTheDocument();
      expect(screen.getByText('当前系统无可用 G045 Taxon 预设')).toBeInTheDocument();
      expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
      expect(screen.queryByRole('button', { name: '保存例行配置' })).toBeNull();
    });

    it('renders contract-error alert and zero checkboxes/save when multiple g045 presets exist', async () => {
      activeRoutes = [
        {
          test: '/api/agents/presets/',
          handler: () =>
            jsonResponse([
              { id: 1, name: 'Alessandro', agent_type: 'g045', is_visible: true },
              { id: 4, name: 'Second G045', agent_type: 'g045', is_visible: true },
            ]),
        },
        {
          test: '/api/core/config/',
          handler: () => jsonResponse(defaultConfig),
        },
      ];

      renderApp(['/settings/routine']);

      expect(await screen.findByRole('heading', { name: '后台例行' })).toBeInTheDocument();
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(/系统契约异常/);
      expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
      expect(screen.queryByRole('button', { name: '保存例行配置' })).toBeNull();
    });

    it('renders contract-error alert and zero checkboxes/save when canonical g045 id is invalid', async () => {
      activeRoutes = [
        {
          test: '/api/agents/presets/',
          handler: () =>
            jsonResponse([
              { id: 0, name: 'Invalid G045', agent_type: 'g045', is_visible: true },
            ]),
        },
        {
          test: '/api/core/config/',
          handler: () => jsonResponse(defaultConfig),
        },
      ];

      renderApp(['/settings/routine']);

      expect(await screen.findByRole('heading', { name: '后台例行' })).toBeInTheDocument();
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(/系统契约异常/);
      expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
      expect(screen.queryByRole('button', { name: '保存例行配置' })).toBeNull();
    });

    it('displays read-only schedule preview with active window and deep org day/hour', async () => {
      renderApp(['/settings/routine']);

      expect(await screen.findByRole('heading', { name: '后台例行' })).toBeInTheDocument();

      // Active window: 09:00 – 22:00
      expect(screen.getByText('09:00 – 22:00')).toBeInTheDocument();

      // Deep org: 周一 03:00 (weekday=0=Mon, hour=3)
      expect(screen.getByText('周一 03:00')).toBeInTheDocument();

      // Read-only indicator present
      expect(screen.getByText('只读展示')).toBeInTheDocument();

      // No interactive time setting button
      expect(screen.queryByRole('button', { name: /时间设置|编辑时间/i })).toBeNull();
    });

    it('maps backend deep_maintenance_weekday=6 to 周日 (0=Mon … 6=Sun)', async () => {
      activeRoutes = [
        {
          test: '/api/agents/presets/',
          handler: () => jsonResponse(defaultPresets),
        },
        {
          test: '/api/core/config/',
          method: 'GET',
          handler: () => jsonResponse({ ...defaultConfig, deep_maintenance_weekday: 6, deep_maintenance_hour: 1 }),
        },
      ];

      renderApp(['/settings/routine']);

      expect(await screen.findByRole('heading', { name: '后台例行' })).toBeInTheDocument();
      expect(screen.getByText('周日 01:00')).toBeInTheDocument();
    });

    it('renders explicit error state when config query fails, refusing fake empty', async () => {
      activeRoutes = [
        {
          test: '/api/agents/presets/',
          handler: () => jsonResponse(defaultPresets),
        },
        {
          test: '/api/core/config/',
          handler: () => jsonResponse({ error: 'Server error' }, 500),
        },
      ];

      renderApp(['/settings/routine']);

      expect(await screen.findByRole('alert')).toBeInTheDocument();
      expect(screen.getByText('无法加载例行任务配置')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument();
    });
  });

  // ── 4. Notifications Panel Delivery & Invariants ─────────────────────────
  describe('Notifications Panel Delivery & Invariants', () => {
    it('renders NotificationsPanel surface on /settings/notifications', async () => {
      renderApp(['/settings/notifications']);

      expect(await screen.findByRole('heading', { name: '通知设置' })).toBeInTheDocument();
      expect(screen.getByText('推送服务状态')).toBeInTheDocument();
      expect(screen.getByText('设备名称')).toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: '设备名称' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '保存设备名' })).toBeInTheDocument();
    });

    it('strictly satisfies negative invariants on mount: no unprompted pushApi or subscription calls', async () => {
      renderApp(['/settings/notifications']);

      expect(await screen.findByRole('heading', { name: '通知设置' })).toBeInTheDocument();

      // No push API calls were made (subscription / device registration)
      const pushCalls = fetchMock.mock.calls.filter((call) => {
        const urlStr = typeof call[0] === 'string' ? call[0] : (call[0] as Request).url;
        return urlStr.includes('/api/push') && !urlStr.includes('/assistant-arrivals/');
      });
      expect(pushCalls.length).toBe(0);
    });
  });
});
