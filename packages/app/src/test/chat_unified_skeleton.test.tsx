import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { buildHeaderTelemetry } from '../features/chat/headerTelemetry';
import { normalizeRuntimeTelemetry } from '../features/chat/runtime/events';
import { MessageContent } from '../features/chat/MessageContent';
import { MessagePresentations } from '../features/chat/presentations/MessagePresentations';
import { PinBoard } from '../features/chat/inlineTags/PinBoard';
import { ComposerSplitTrigger } from '../features/chat/ComposerSplitTrigger';
import { DEFAULT_THEME_PACK, getThemePack } from '../themes/registry';
import { ThemeSlotIcon } from '../themes/ThemeSlotIcon';
import { TagInput } from '../features/tags/TagInput';
import {
  DEFAULT_COMPOSER_PLACEHOLDER,
  fetchComposerPlaceholder,
  readComposerPlaceholder,
  useComposerPlaceholder,
  writeComposerPlaceholder,
} from '../features/chat/composerPlaceholder';
import { NotificationRuntime } from '../features/notifications/NotificationRuntime';
import { installFetch, jsonResponse, unmockFetch } from './helpers';

function wrapQuery(ui: ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe('REQ_20261213 neutral skeleton & theme slot fallback', () => {
  it('resolves unknown theme pack IDs to DEFAULT_THEME_PACK and exposes Naturalist pack slots', () => {
    expect(getThemePack(null)).toBe(DEFAULT_THEME_PACK);
    expect(getThemePack('non-existent-pack')).toBe(DEFAULT_THEME_PACK);

    const naturalist = getThemePack('naturalist');
    expect(naturalist.id).toBe('naturalist');
    expect(naturalist.forcedTheme).toBe('light');
    expect(naturalist.decor?.hideAura).toBe(true);
    expect(naturalist.decor?.foldedPinStyle).toBe('scroll');
    expect(naturalist.decor?.sheetPresentation).toBe('top-drop');
    expect(naturalist.assets?.headerBanner).toBe('/themes/naturalist/header_snakes_only.webp');
    expect(naturalist.icons?.send).toBeDefined();

    render(<ThemeSlotIcon slot="send" fallback={<span data-testid="default-send-icon">S</span>} />);
    expect(screen.getByTestId('default-send-icon')).toBeInTheDocument();
  });

  it('formats header telemetry for direct msg vs managed runtime agy/pi and hides last-turn stats on reload', () => {
    const freshDirect = buildHeaderTelemetry({
      endpoint: { execution_type: 'direct_api', provider: 'deepseek' },
      totalCount: 23,
      lastTurn: null,
      sessionType: 'full',
    });
    // Per ReactSheet §5.0: when lastTurn / context_count is absent or null,
    // hide the number and display only the channel label — never fall back to DB totalCount.
    expect(freshDirect.leftText).toBe('msg');
    expect(freshDirect.count).toBeNull();
    expect(freshDirect.rightText).toBeNull();

    const parsedNullCount = normalizeRuntimeTelemetry({
      input_chars: 1200,
      output_chars: 300,
      context_count: null,
    });
    expect(parsedNullCount?.contextCount).toBeNull();
    const directWithNull = buildHeaderTelemetry({
      endpoint: { execution_type: 'direct_api', provider: 'deepseek' },
      totalCount: 23,
      lastTurn: parsedNullCount,
      sessionType: 'full',
    });
    expect(directWithNull.leftText).toBe('msg');
    expect(directWithNull.count).toBeNull();
    expect(directWithNull.rightText).toBe('in:1.2k/out:300');

    const parsedTurn = normalizeRuntimeTelemetry({
      input_chars: 23400,
      cached_input_chars: 11500,
      output_chars: 1200,
      context_count: 18,
      context_count_source: 'direct_lite',
    });
    expect(parsedTurn?.contextCount).toBe(18);

    const activeDirect = buildHeaderTelemetry({
      endpoint: { execution_type: 'direct_api', provider: 'deepseek' },
      totalCount: 23,
      lastTurn: parsedTurn,
      sessionType: 'lite',
    });
    expect(activeDirect.leftText).toBe('msg: 18');
    expect(activeDirect.rightText).toBe('in:23k/hit:12k(0.49)/out:1.2k');

    const agyNoCount = buildHeaderTelemetry({
      endpoint: { execution_type: 'managed_runtime', provider: 'antigravity' },
      totalCount: 99,
      lastTurn: null,
      sessionType: 'full',
    });
    expect(agyNoCount.leftText).toBe('agy');
    expect(agyNoCount.count).toBeNull();

    const piWithCount = buildHeaderTelemetry({
      endpoint: { execution_type: 'managed_runtime', provider: 'pi' },
      totalCount: 99,
      lastTurn: { contextCount: 7, inputChars: 4200, outputChars: 500 },
      sessionType: 'full',
    });
    expect(piWithCount.leftText).toBe('pi: 7');
    expect(piWithCount.rightText).toBe('in:4.2k/out:500');

    // Prefers canonical token fields over char-based fallbacks when backend sends them
    const vertexTokens = normalizeRuntimeTelemetry({
      input_tokens: 27402,
      cache_read_tokens: 25086,
      output_tokens: 233,
      thinking_tokens: 0,
      total_tokens: 27635,
      input_chars: 155006,
      output_chars: 749,
      cached_input_chars: 25086,
      context_count: 14,
    });
    const vertexHeader = buildHeaderTelemetry({
      endpoint: { execution_type: 'direct_api', provider: 'vertex' },
      totalCount: 99,
      lastTurn: vertexTokens,
      sessionType: 'full',
    });
    expect(vertexHeader.leftText).toBe('msg: 14');
    expect(vertexHeader.rightText).toBe('in:27k/hit:25k(0.92)/out:233');
  });

  it('folds code blocks longer than 8 lines when settled, keeps streaming open, and keeps <=8 lines expanded', () => {
    const shortCode = '```ts\nconst a = 1;\nconst b = 2;\n```';
    const longCode = `\`\`\`python\n${Array.from({ length: 10 }, (_, i) => `line_${i} = ${i}`).join('\n')}\n\`\`\``;

    const { rerender, container } = render(<MessageContent content={shortCode} />);
    expect(container.querySelector('.app-code-wrap')?.getAttribute('data-folded')).toBe('false');
    expect(container.querySelector('pre.app-code-block')).not.toBeNull();

    // Streaming >8 lines stays open until settled
    rerender(<MessageContent content={longCode} streaming />);
    expect(container.querySelector('.app-code-wrap')?.getAttribute('data-folded')).toBe('false');
    expect(container.querySelector('pre.app-code-block')).not.toBeNull();

    // Once settled, auto-folds into Folded Folio bar
    rerender(<MessageContent content={longCode} streaming={false} />);
    expect(container.querySelector('.app-code-wrap')?.getAttribute('data-folded')).toBe('true');
    expect(container.querySelector('pre.app-code-block')).toBeNull();
    expect(screen.getByText('(10 lines)')).toBeInTheDocument();

    // Clicking fold trigger expands full code block
    fireEvent.click(screen.getByRole('button', { name: /python.*10 lines/i }));
    expect(container.querySelector('.app-code-wrap')?.getAttribute('data-folded')).toBe('false');
    expect(container.querySelector('pre.app-code-block')).not.toBeNull();
  });

  it('wraps top-level styled raw HTML blocks (without double-wrapping nested divs) and AI-generated images in ObservationCase', () => {
    const htmlMd =
      '<div style="padding:8px"><div style="color:red">nested</div></div>\n\n<span style="color:blue">inline</span>';
    const { container } = render(<MessageContent content={htmlMd} />);

    const htmlCases = container.querySelectorAll('[data-obs-kind="html"]');
    expect(htmlCases).toHaveLength(1);
    expect(screen.getByText('nested')).toBeInTheDocument();
    expect(screen.getByText('inline').closest('[data-obs-kind="html"]')).toBeNull();

    // Expand opens fullscreen preview dialog
    fireEvent.click(screen.getByRole('button', { name: '全屏查看内嵌视图' }));
    expect(screen.getByRole('dialog', { name: '内嵌视图全屏预览' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '关闭全屏观察窗' }));
    expect(screen.queryByRole('dialog', { name: '内嵌视图全屏预览' })).toBeNull();

    // Assistant generated image presentation wraps inside ObservationCase(image)
    const imgRender = render(
      <MessagePresentations
        role="assistant"
        presentations={[
          {
            key: 'assistant_artifact:42',
            surface: 'image',
            owner: 'agy_generate_image',
            position: 0,
            label: '',
            card: null,
            media: {
              key: 'message_attachment:42',
              ref: { type: 'message_attachment', id: 42 },
              kind: 'image',
              source: 'agy_image',
              status: 'ready',
              position: 0,
              displayName: 'specimen.png',
              mimeType: 'image/png',
              fileSize: 1024,
              contentUrl: '/api/media/42/',
              durationMs: null,
              errorCode: null,
              originalFilename: 'specimen.png',
            },
          },
        ]}
      />,
    );
    expect(imgRender.container.querySelectorAll('[data-obs-kind="image"]')).toHaveLength(1);
    expect(imgRender.getByRole('button', { name: '放大查看生成图像' })).toBeInTheDocument();
  });

  it('keeps draft pins expanded by default while folding persisted pins until clicked', () => {
    wrapQuery(
      <PinBoard
        conversationId={55}
        assistantName="Alessandro"
        draftPins={[{ id: 'd1', body: '待发提醒', color: 'butter' }]}
        pins={[
          { id: 10, content: '已落库便签', author: 'assistant', color: 'mint', createdAt: '2026-12-13T10:00:00Z' },
        ]}
      />,
    );

    // Draft pin is expanded immediately
    expect(screen.getByText('待发送')).toBeInTheDocument();
    expect(screen.getByText('待发提醒')).toBeInTheDocument();

    // Persisted pin defaults folded
    const expandBtn = screen.getByRole('button', { name: '展开便签：已落库便签' });
    expect(expandBtn).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: '取消便签：已落库便签' })).toBeNull();

    // Clicking expands and reveals delete + collapse controls
    fireEvent.click(expandBtn);
    expect(screen.getByRole('button', { name: '取消便签：已落库便签' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '收起便签：已落库便签' }));
    expect(screen.getByRole('button', { name: '展开便签：已落库便签' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('supports click primary, right-click menu, and long-press menu on ComposerSplitTrigger', () => {
    vi.useFakeTimers();
    try {
      const onPrimary = vi.fn();
      const onSecondary = vi.fn();
      render(
        <ComposerSplitTrigger
          side="left"
          primaryAriaLabel="主动作"
          primaryIcon={<span>P</span>}
          onPrimaryClick={onPrimary}
          menuAriaLabel="二级菜单"
          caretAriaLabel="展开二级菜单"
          items={[
            {
              id: 'sec',
              label: '次动作',
              ariaLabel: '次动作',
              icon: <span>S</span>,
              onSelect: onSecondary,
            },
          ]}
        />,
      );

      const primary = screen.getByRole('button', { name: '主动作' });
      fireEvent.click(primary);
      expect(onPrimary).toHaveBeenCalledTimes(1);

      // Right-click opens secondary menu
      fireEvent.contextMenu(primary);
      fireEvent.click(screen.getByRole('menuitem', { name: '次动作' }));
      expect(onSecondary).toHaveBeenCalledTimes(1);

      // Long-press opens menu without firing trailing click
      fireEvent.pointerDown(primary, { pointerId: 1, button: 0, pointerType: 'touch', clientY: 100 });
      act(() => {
        vi.advanceTimersByTime(260);
      });
      expect(screen.getByRole('menu', { name: '二级菜单' })).toBeInTheDocument();
      fireEvent.pointerUp(primary, { pointerId: 1, clientY: 100 });
      fireEvent.click(primary);
      expect(onPrimary).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('auto-strips leading # in stacked TagInput and toggles standard tags without prose', () => {
    const onChange = vi.fn();
    wrapQuery(
      <TagInput
        id="test-tags"
        label="Tag"
        value={['雨夜']}
        onChange={onChange}
        layout="stacked"
        showStandardTags
      />,
    );

    const input = screen.getByLabelText('Tag') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '##博物手稿' } });
    expect(input.value).toBe('博物手稿');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith(['雨夜', '博物手稿']);

    // Standard tags are clickable buttons with no explanatory annotation
    fireEvent.click(screen.getByRole('button', { name: '标准标签 #theater' }));
    expect(onChange).toHaveBeenLastCalledWith(['雨夜', 'theater']);
  });

  it('preserves internal spaces and refreshes composer_placeholder alongside message-check polling', async () => {
    window.localStorage.clear();
    writeComposerPlaceholder('hello world ');
    expect(readComposerPlaceholder()).toBe('hello world ');

    let serverPlaceholder = '今天 想聊什么？';
    installFetch([
      {
        test: '/api/core/ui-prefs/',
        method: 'GET',
        handler: () => jsonResponse({ composer_placeholder: serverPlaceholder }),
      },
    ]);

    expect(await fetchComposerPlaceholder()).toBe('今天 想聊什么？');

    vi.useFakeTimers();
    try {
      function Probe() {
        const { effectivePlaceholder } = useComposerPlaceholder({ hydrate: true });
        return <input aria-label="composer-probe" placeholder={effectivePlaceholder} readOnly />;
      }

      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/chat/1']}>
            <NotificationRuntime>
              <Probe />
            </NotificationRuntime>
          </MemoryRouter>
        </QueryClientProvider>,
      );

      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(screen.getByLabelText('composer-probe')).toHaveAttribute('placeholder', '今天 想聊什么？');

      // Backend updates placeholder via CLI; next 15s message-check poll refreshes it
      serverPlaceholder = '今晚想听什么故事？';
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15000);
      });
      expect(screen.getByLabelText('composer-probe')).toHaveAttribute('placeholder', '今晚想听什么故事？');

      // Backend clears placeholder; next 15s poll falls back to default
      serverPlaceholder = '';
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15000);
      });
      expect(screen.getByLabelText('composer-probe')).toHaveAttribute(
        'placeholder',
        DEFAULT_COMPOSER_PLACEHOLDER,
      );
    } finally {
      vi.useRealTimers();
      unmockFetch();
      window.localStorage.clear();
    }
  });
});
