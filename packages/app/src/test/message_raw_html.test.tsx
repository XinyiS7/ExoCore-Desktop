import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { MessageContent } from '../features/chat/MessageContent';

/**
 * Raw HTML in Chat: agent-authored cards render, untrusted markup cannot.
 *
 * Guards the plugin order invariant inside MessageContent — rehype-raw →
 * rehype-sanitize → rehype-highlight → rehype-katex — plus the two ways this
 * feature usually breaks: fenced code being eaten as HTML, and math/highlight
 * losing their generated markup to the sanitizer.
 */
describe('MessageContent raw HTML cards', () => {
  it('renders inline styles on div and span', () => {
    const content = [
      '<div style="border: 1px solid rgb(200, 0, 0); padding: 8px">',
      '',
      '卡片 <span style="color: rgb(255, 0, 0)">重点</span>',
      '',
      '</div>',
    ].join('\n');
    const { container } = render(<MessageContent content={content} />);

    const cards = container.querySelectorAll('div[style]');
    expect(cards).toHaveLength(1);
    expect((cards[0] as HTMLElement).style.padding).toBe('8px');

    const span = container.querySelector('span[style]') as HTMLElement | null;
    expect(span).not.toBeNull();
    expect(span?.textContent).toBe('重点');
    expect(span?.style.color).toBe('rgb(255, 0, 0)');
    // Style survived sanitizing as a real attribute, not as literal text.
    expect(container.textContent).not.toContain('style="');
  });

  it('renders details/summary with the open attribute', () => {
    const content = '<details open>\n<summary>展开副标题</summary>\n<b>折叠里的内容</b>\n</details>';
    const { container } = render(<MessageContent content={content} />);

    const details = container.querySelector('details');
    expect(details).not.toBeNull();
    expect(details?.hasAttribute('open')).toBe(true);
    expect(container.querySelector('summary')?.textContent).toBe('展开副标题');
    expect(details?.textContent).toContain('折叠里的内容');
  });

  it('keeps HTML inside fenced and inline code literal', () => {
    const content = ['```html', '<div style="color:red">不该被渲染</div>', '```', '', '用 `<details>` 包起来'].join('\n');
    const { container } = render(<MessageContent content={content} />);

    const block = container.querySelector('pre code');
    expect(block?.textContent).toContain('<div style="color:red">');
    // Nothing from the fence (or the inline code) became an element.
    expect(container.querySelectorAll('div[style]')).toHaveLength(0);
    expect(container.querySelector('details')).toBeNull();
    expect(container.querySelector('code.app-inline-code')?.textContent).toBe('<details>');
  });

  it('drops script, iframe, inline handlers and javascript: URLs', () => {
    const content = [
      '<script>window.__rawHtmlXss = 1</script>',
      '',
      '<iframe src="https://example.com"></iframe>',
      '',
      '<img src="x" onerror="window.__rawHtmlXss = 2">',
      '',
      '<a href="javascript:window.__rawHtmlXss = 3">链接</a>',
      '',
      '正常文本',
    ].join('\n');
    const { container } = render(<MessageContent content={content} />);

    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('iframe')).toBeNull();
    expect(container.querySelector('style')).toBeNull();
    expect(container.querySelector('img')?.getAttribute('onerror')).toBeNull();
    expect(container.querySelector('a')?.getAttribute('href') ?? '').not.toContain('javascript');
    expect((window as unknown as Record<string, unknown>).__rawHtmlXss).toBeUndefined();
    expect(container.textContent).toContain('正常文本');
  });

  it('renders cards, KaTeX math and highlighted code in the same message', () => {
    const content = [
      '<div style="padding: 4px">公式如下：</div>',
      '',
      'Inline math: $x^2 + y^2 = z^2$',
      '',
      '```js',
      'const answer = 42;',
      '```',
    ].join('\n');
    const { container } = render(<MessageContent content={content} />);

    // Sanitizer ran before katex, so the classes remark-math needs survived it.
    expect(container.querySelector('.katex')).not.toBeNull();
    expect(container.querySelector('div[style]')).not.toBeNull();
    // Fenced code goes through CodeBlock (lang label + copy button) and
    // preserves rehype-highlight's hljs span tree (#95).
    expect(container.querySelector('.app-code-lang')?.textContent).toBe('js');
    const codeEl = container.querySelector('pre.app-code-block code');
    expect(codeEl?.classList.contains('hljs')).toBe(true);
    expect(codeEl?.querySelector('.hljs-keyword')?.textContent).toBe('const');
    expect(codeEl?.querySelector('.hljs-number')?.textContent).toBe('42');
    expect(codeEl?.textContent).toBe('const answer = 42;\n');
  });

  it('preserves hljs token spans while copying plain source text (#95)', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const content = [
      'Inline `const x = 1` stays inline.',
      '',
      '```js',
      'const greeting = "hello";',
      '```',
    ].join('\n');
    const { container, getByRole } = render(<MessageContent content={content} />);

    // Inline code remains unhighlighted inline chip.
    const inlineCode = container.querySelector('code.app-inline-code');
    expect(inlineCode?.textContent).toBe('const x = 1');
    expect(inlineCode?.classList.contains('hljs')).toBe(false);

    // Block code retains hljs classes & spans, and textContent equals raw source.
    const blockCode = container.querySelector('pre.app-code-block code');
    expect(blockCode?.classList.contains('hljs')).toBe(true);
    expect(blockCode?.querySelector('.hljs-keyword')?.textContent).toBe('const');
    expect(blockCode?.querySelector('.hljs-string')?.textContent).toBe('"hello"');
    expect(blockCode?.textContent).toBe('const greeting = "hello";\n');

    fireEvent.click(getByRole('button', { name: '复制代码' }));
    expect(writeText).toHaveBeenCalledWith('const greeting = "hello";\n');
  });

  it('survives an HTML tag that is still streaming in', () => {
    const partial = '<div style="color:red"\n\n半截卡片';
    expect(() => render(<MessageContent content={partial} />)).not.toThrow();

    const { container } = render(<MessageContent content={'<details>\n<summary>标题'} />);
    expect(() => container.textContent).not.toThrow();
  });
});
