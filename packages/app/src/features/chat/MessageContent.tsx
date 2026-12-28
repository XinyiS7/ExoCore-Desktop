import {
  createContext,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type AnchorHTMLAttributes,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { Check, ChevronDown, ChevronRight, Copy } from 'lucide-react';
import { ThemeSlotIcon } from '../../themes/ThemeSlotIcon';
import { TopLevelObservationCase } from './ObservationCase';
import ReactMarkdown, { defaultUrlTransform, type Components, type ExtraProps, type UrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeHighlight from 'rehype-highlight';
import rehypeKatex from 'rehype-katex';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema, type Options as SanitizeSchema } from 'rehype-sanitize';
import { LocalFileLink, type LocalFilePreviewTarget } from './localFile/LocalFileLink';
import { LOCAL_FILE_PROTOCOL, fromLocalFileMarker, remarkLocalFileLinks } from './localFile/localFileLinks';
import { LifeUpLink } from './lifeup/LifeUpLink';
import { LIFEUP_OCC_ATTR, isClaimableLifeUpHref, rehypeLifeUpIndex } from './lifeup/lifeupLinks';
import { InlineTagView } from './inlineTags/InlineTagViews';
import { withTagPlaceholders, type InlineTagRole, type PlacedTag } from './inlineTags/placeholders';
import type { SpeakUiState } from './inlineTags/speakContract';
import type { InlineRollView, InlineSpeakAttemptView, PresentationView } from './types';
import { AudioPlayerBubble } from './audio/AudioPlayerBubble';

/**
 * Read-only persisted-message renderer (Plan §6.6 / Task 7.5).
 * - Markdown/GFM + code highlight + KaTeX math stay readable;
 * - raw HTML IS rendered so agents can emit inline cards (`<div style="…">`,
 *   `<span style="…">`, `<details>`, `<figure>`, …); every node passes
 *   rehype-sanitize first, so `script`/`style`/`iframe`/`form`/`svg`, every
 *   `on*` handler and `javascript:` URLs never reach React;
 * - Mermaid is lazy-loaded only when a mermaid fence actually appears.
 *
 * Plugin order is load-bearing: raw → sanitize → lifeupIndex → highlight → katex.
 * The sanitizer therefore only ever inspects untrusted (agent/user) input, and the
 * hljs/katex markup generated afterwards is never stripped. `className` must
 * survive sanitizing because remark-math marks math with
 * `math-inline`/`math-display` classes that rehype-katex looks for.
 *
 * Local file links (#91): `remarkLocalFileLinks` rewrites Markdown links to
 * `file:///` / drive paths into an `exo-local:` marker; sanitize and the custom
 * `urlTransform` let only that marker through, and the `a` component renders it
 * as a preview entry (only when both ids are given) or a copy-only path.
 *
 * LifeUp links (#136 / #138): `lifeup:` URLs on `<a href>` are additionally
 * allow-listed and passed through `urlTransform` verbatim (parameters are
 * pre-percent-encoded by the backend); `rehypeLifeUpIndex` marks per-href
 * occurrence and `LifeUpLink` enforces local one-time claim state on persisted
 * assistant messages for claimable methods.
 */

const LIFEUP_PROTOCOL = 'lifeup';
const LIFEUP_URL_RE = /^lifeup:/i;

const RAW_HTML_SCHEMA: SanitizeSchema = {
  ...defaultSchema,
  // Allow-list extension only: presentation-oriented elements agents use in
  // cards. Anything unnamed (script/style/iframe/form/svg/video/…) stays
  // stripped by the default schema.
  tagNames: [...(defaultSchema.tagNames ?? []), 'figure', 'figcaption', 'mark'],
  protocols: {
    ...defaultSchema.protocols,
    href: [...(defaultSchema.protocols?.href ?? []), LOCAL_FILE_PROTOCOL, LIFEUP_PROTOCOL],
  },
  attributes: {
    ...defaultSchema.attributes,
    // Inline `style` is the point of the feature; `className` carries both
    // author classes and the math markers above.
    '*': [...(defaultSchema.attributes?.['*'] ?? []), 'style', 'className'],
    // #130: inline action tag placeholders (index into this message's tags).
    div: [...(defaultSchema.attributes?.div ?? []), 'dataItagRef'],
    span: [...(defaultSchema.attributes?.span ?? []), 'dataItagRef'],
  },
};

/** Tag names that reach the raw-HTML stage as markup; everything else stays text (#130 CP1-F01/F03). */
const HTML_TAG_NAMES: ReadonlySet<string> = new Set(RAW_HTML_SCHEMA.tagNames ?? []);

function extractText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (typeof node === 'object' && node !== null && 'props' in node) {
    return extractText((node as { props: { children?: ReactNode } }).props.children ?? '');
  }
  return '';
}

// ── Mermaid (lazy singleton; loaded only when required) ───────────────────

type MermaidApi = typeof import('mermaid').default;
let mermaidPromise: Promise<MermaidApi> | null = null;

function loadMermaid(): Promise<MermaidApi> {
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid').then((module) => {
      const api = module.default;
      api.initialize({ startOnLoad: false, securityLevel: 'strict' });
      return api;
    });
  }
  return mermaidPromise;
}

function MermaidDiagram({ code }: { code: string }) {
  const rawId = useId();
  const elementId = useMemo(() => `v4m-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`, [rawId]);
  const [state, setState] = useState<{ kind: 'loading' } | { kind: 'ok'; svg: string } | { kind: 'error'; message: string }>({
    kind: 'loading',
  });

  useEffect(() => {
    let live = true;
    setState({ kind: 'loading' });
    loadMermaid()
      .then(async (api) => {
        const { svg } = await api.render(elementId, code);
        if (live) setState({ kind: 'ok', svg });
      })
      .catch((cause: unknown) => {
        if (live) {
          setState({
            kind: 'error',
            message: cause instanceof Error ? cause.message : '图表渲染失败',
          });
        }
      });
    return () => {
      live = false;
    };
  }, [code, elementId]);

  if (state.kind === 'ok') {
    return <div className="app-mermaid" dangerouslySetInnerHTML={{ __html: state.svg }} />;
  }
  if (state.kind === 'error') {
    return (
      <pre className="app-code-block">
        <code>{code}</code>
      </pre>
    );
  }
  return <p className="app-muted">渲染图表…</p>;
}

// ── Code blocks ────────────────────────────────────────────────────────────

// Note: the optional copy action is intentionally absent in P1A (razor route,
// C1A-R1-05): no clipboard API surface, hence no silent-failure channel.

const FOLD_LINE_THRESHOLD = 8;

function countCodeLines(code: string): number {
  if (!code) return 0;
  return code.replace(/\n$/, '').split('\n').length;
}

function CodeBlock({
  lang,
  code,
  codeClassName,
  streaming = false,
  children,
}: {
  lang: string;
  code: string;
  codeClassName?: string;
  streaming?: boolean;
  children?: ReactNode;
}) {
  const lineCount = countCodeLines(code);
  const foldable = lang !== 'mermaid' && lineCount > FOLD_LINE_THRESHOLD;
  const [copied, setCopied] = useState(false);
  const [userToggled, setUserToggled] = useState(false);
  const [collapsed, setCollapsed] = useState<boolean>(() => foldable && !streaming);
  const copyTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
    };
  }, []);

  // Keep streaming code blocks open while generating, then auto-fold long
  // blocks once settled unless the reader explicitly toggled it.
  useEffect(() => {
    if (userToggled) return;
    if (streaming) {
      setCollapsed(false);
    } else if (foldable) {
      setCollapsed(true);
    }
  }, [streaming, foldable, userToggled]);

  const handleCopy = async () => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
      copyTimeoutRef.current = window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Graceful fallback: silently ignore or let user select text manually
    }
  };

  const handleToggleFold = () => {
    setUserToggled(true);
    setCollapsed((prev) => !prev);
  };

  if (lang === 'mermaid') {
    return (
      <div className="app-code-wrap">
        <div className="app-code-head">
          <span className="app-code-lang">mermaid</span>
          <button
            type="button"
            className="app-code-copy-btn"
            onClick={handleCopy}
            title={copied ? '已复制代码' : '复制代码'}
            aria-label={copied ? '已复制代码' : '复制代码'}
          >
            {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
            <span>{copied ? '已复制' : '复制'}</span>
          </button>
        </div>
        <MermaidDiagram code={code} />
      </div>
    );
  }
  return (
    <div
      className={`app-code-wrap${foldable ? ' app-code-wrap--foldable' : ''}${collapsed ? ' app-code-wrap--folded' : ''}`}
      data-folded={collapsed ? 'true' : 'false'}
    >
      <div className="app-code-head">
        {foldable ? (
          <button
            type="button"
            className="app-code-fold-btn"
            onClick={handleToggleFold}
            aria-expanded={!collapsed}
          >
            <ThemeSlotIcon
              slot={collapsed ? 'folioExpand' : 'folioCollapse'}
              size={13}
              fallback={
                collapsed ? (
                  <ChevronRight size={13} aria-hidden="true" />
                ) : (
                  <ChevronDown size={13} aria-hidden="true" />
                )
              }
            />
            <span className="app-code-lang">{lang || 'code'}</span>
            <span className="app-code-lines">({lineCount} lines)</span>
            <span className="app-code-fold-hint">{collapsed ? '展开' : '收起'}</span>
          </button>
        ) : (
          <span className="app-code-lang">{lang || 'code'}</span>
        )}
        <button
          type="button"
          className="app-code-copy-btn"
          onClick={handleCopy}
          title={copied ? '已复制代码' : '复制代码'}
          aria-label={copied ? '已复制代码' : '复制代码'}
        >
          {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
          <span>{copied ? '已复制' : '复制'}</span>
        </button>
      </div>
      {!collapsed ? (
        <pre className="app-code-block">
          <code className={codeClassName || undefined}>{children ?? code}</code>
        </pre>
      ) : null}
    </div>
  );
}

// ── Markdown components ────────────────────────────────────────────────────

/** Everything a Markdown component needs from the message it is drawn in. */
interface MessageRenderState {
  tags: readonly PlacedTag[];
  conversationId?: number;
  messageId?: number;
  localFilePending?: boolean;
  streaming: boolean;
  voicePending: boolean;
  inlineRolls?: readonly InlineRollView[];
  inlineVoices?: readonly PresentationView[];
  inlineSpeaks?: readonly InlineSpeakAttemptView[];
  getSpeakUiState?: MessageContentProps['getSpeakUiState'];
  onRetrySpeak?: MessageContentProps['onRetrySpeak'];
  assistantName?: string;
  lifeupScope: string;
}

/**
 * Read by the components below, which must stay module-level constants: React
 * unmounts a subtree whose component type changes, and with it a playing voice
 * or an opened spoiler (CP5-F02).
 */
const MessageRenderContext = createContext<MessageRenderState>({
  tags: [],
  streaming: false,
  voicePending: false,
  lifeupScope: '',
});

/** The view of the inline tag a placeholder element stands for (index into this message's tags). */
function PlacedTagSlot({ tagRef }: { tagRef: unknown }) {
  const message = useContext(MessageRenderContext);
  const placed = typeof tagRef === 'string' ? message.tags[Number(tagRef)] : undefined;
  if (!placed) return null;
  const { conversationId, messageId, localFilePending, assistantName, lifeupScope } = message;
  const { tag, index } = placed;
  const nestedScope = lifeupScope ? `${lifeupScope}/tag:${index}` : `tag:${index}`;
  const media = message.inlineVoices?.find((v) => v.inlineTagIndex === index)?.media;
  return (
    <InlineTagView
      tag={tag}
      streaming={message.streaming}
      renderBody={(body) => (
        <MessageContent
          content={body}
          conversationId={conversationId}
          messageId={messageId}
          localFilePending={localFilePending}
          assistantName={assistantName}
          lifeupScope={nestedScope}
        />
      )}
      roll={message.inlineRolls?.find((r) => r.tagIndex === index)}
      voice={
        media ? <AudioPlayerBubble attachment={media} conversationId={conversationId} transcriptEligible /> : undefined
      }
      voicePending={message.voicePending}
      speakAttempt={message.inlineSpeaks?.find((a) => a.tagIndex === index)}
      speakUi={messageId === undefined ? undefined : message.getSpeakUiState?.(messageId, index)}
      onRetrySpeak={messageId === undefined ? undefined : () => message.onRetrySpeak?.(messageId, index)}
      assistantName={assistantName}
    />
  );
}

function MarkdownPre({ children }: ComponentProps<'pre'>) {
  const { streaming } = useContext(MessageRenderContext);
  // react-markdown renders the (custom) code component as a child element
  // with props on it — lift className/children into our own block wrapper
  // while preserving rehype-highlight's span tree for syntax coloring (#95).
  const codeChild = (Array.isArray(children) ? children : [children]).find(
    (child) => typeof child === 'object' && child !== null && 'props' in child,
  ) as { props?: { className?: string; children?: ReactNode } } | undefined;
  if (codeChild?.props) {
    const className = codeChild.props.className ?? '';
    const lang =
      className
        .split(' ')
        .find((token) => token.startsWith('language-'))
        ?.replace('language-', '') ?? '';
    return (
      <CodeBlock
        lang={lang}
        code={extractText(codeChild.props.children)}
        codeClassName={className}
        streaming={streaming}
      >
        {codeChild.props.children}
      </CodeBlock>
    );
  }
  return <pre className="app-code-block">{children}</pre>;
}

function MarkdownCode({ children, className }: ComponentProps<'code'>) {
  // rehype-highlight adds `hljs` to every <code>; only block code carries
  // `language-*`, so inline detection stays reliable (V3-proven trick).
  const isInline = !className?.includes('language-');
  if (isInline) {
    return (
      <code className="app-inline-code">
        {children}
      </code>
    );
  }
  return <code className={className}>{children}</code>;
}

function MarkdownTable({ node: _node, children, ...rest }: ComponentProps<'table'> & ExtraProps) {
  return (
    <div className="app-md-table-wrap">
      <table {...rest}>{children}</table>
    </div>
  );
}

function MarkdownDiv({ node: _node, children, ...rest }: ComponentProps<'div'> & ExtraProps) {
  const tagRef = (rest as Record<string, unknown>)['data-itag-ref'];
  if (tagRef !== undefined) return <PlacedTagSlot tagRef={tagRef} />;
  const divEl = <div {...rest}>{children}</div>;
  if (rest.style !== undefined) {
    return <TopLevelObservationCase kind="html">{divEl}</TopLevelObservationCase>;
  }
  return divEl;
}

function MarkdownFigure({ node: _node, children, ...rest }: ComponentProps<'figure'> & ExtraProps) {
  return (
    <TopLevelObservationCase kind="html">
      <figure {...rest}>{children}</figure>
    </TopLevelObservationCase>
  );
}

function MarkdownSpan({ node: _node, children, ...rest }: ComponentProps<'span'> & ExtraProps) {
  const tagRef = (rest as Record<string, unknown>)['data-itag-ref'];
  if (tagRef !== undefined) return <PlacedTagSlot tagRef={tagRef} />;
  return <span {...rest}>{children}</span>;
}

function MarkdownLink({ node: _node, href, children, ...rest }: ComponentProps<'a'> & ExtraProps) {
  const { conversationId, messageId, localFilePending, streaming, lifeupScope } = useContext(MessageRenderContext);
  const rawHref = fromLocalFileMarker(href);
  if (rawHref !== null) {
    const target: LocalFilePreviewTarget | undefined =
      conversationId !== undefined && messageId !== undefined ? { conversationId, messageId } : undefined;
    return (
      <LocalFileLink rawHref={rawHref} target={target} pending={localFilePending}>
        {children}
      </LocalFileLink>
    );
  }
  const { [LIFEUP_OCC_ATTR]: occRaw, ...anchorRest } = rest as AnchorHTMLAttributes<HTMLAnchorElement> & {
    [LIFEUP_OCC_ATTR]?: string;
  };
  if (typeof href === 'string' && isClaimableLifeUpHref(href)) {
    const pending = messageId === undefined && (streaming || Boolean(localFilePending));
    if (messageId !== undefined || pending) {
      const occurrence = typeof occRaw === 'string' && /^\d+$/.test(occRaw) ? Number(occRaw) : 0;
      return (
        <LifeUpLink
          href={href}
          messageId={messageId}
          scope={lifeupScope}
          occurrence={occurrence}
          pending={pending}
          anchorProps={anchorRest}
        >
          {children}
        </LifeUpLink>
      );
    }
  }
  return (
    <a href={href} {...anchorRest}>
      {children}
    </a>
  );
}

const MARKDOWN_COMPONENTS: Components = {
  pre: MarkdownPre,
  code: MarkdownCode,
  table: MarkdownTable,
  div: MarkdownDiv,
  figure: MarkdownFigure,
  span: MarkdownSpan,
  a: MarkdownLink,
};

const urlTransform: UrlTransform = (url, key) => {
  if (fromLocalFileMarker(url) !== null) return url;
  if (key === 'href' && LIFEUP_URL_RE.test(url)) return url;
  return defaultUrlTransform(url);
};

export interface MessageContentProps {
  content: string;
  /** Persisted assistant message: both ids enable local file previews. */
  conversationId?: number;
  messageId?: number;
  /** Streaming assistant reply (no id yet): local links say preview comes later. */
  localFilePending?: boolean;
  /**
   * Chat message bodies only (#130): parse inline action tags for this
   * author role. Omitted (reasoning, tool rows, spoiler bodies) = plain Markdown.
   */
  inlineTags?: InlineTagRole;
  /** The body is still streaming: hold back half tags, animate open speak. */
  streaming?: boolean;
  /** #130 CP2: persisted assistant roll results, matched to `<roll>` chips by tag index. */
  inlineRolls?: readonly InlineRollView[];
  /** #130 CP5: persisted `<speak>` voices, matched to speak cards by tag index. */
  inlineVoices?: readonly PresentationView[];
  /**
   * The voice of a closed `<speak>` may still arrive with the persisted row
   * (#176). Defaults to `streaming`; also true between a reply's end and that row.
   */
  voicePending?: boolean;
  /** #176: persisted `<speak>` attempts, matched to speak cards by tag index. */
  inlineSpeaks?: readonly InlineSpeakAttemptView[];
  getSpeakUiState?: (messageId: number, tagIndex: number) => SpeakUiState;
  onRetrySpeak?: (messageId: number, tagIndex: number) => void;
  /** Conversation agent instance name for roll chip titles. */
  assistantName?: string;
  /** Internal scope prefix for nested inline-tag bodies (#138 LifeUp claim identity). */
  lifeupScope?: string;
}

export function MessageContent({
  content,
  conversationId,
  messageId,
  localFilePending,
  inlineTags,
  streaming = false,
  voicePending = streaming,
  inlineRolls,
  inlineVoices,
  inlineSpeaks,
  getSpeakUiState,
  onRetrySpeak,
  assistantName,
  lifeupScope = '',
}: MessageContentProps) {
  const { markdown, tags } = useMemo(
    () => withTagPlaceholders(content, inlineTags, streaming, HTML_TAG_NAMES),
    [content, inlineTags, streaming],
  );

  return (
    <div className="app-md">
      <MessageRenderContext.Provider
        value={{
          tags,
          conversationId,
          messageId,
          localFilePending,
          streaming,
          voicePending,
          inlineRolls,
          inlineVoices,
          inlineSpeaks,
          getSpeakUiState,
          onRetrySpeak,
          assistantName,
          lifeupScope,
        }}
      >
        <ReactMarkdown
          remarkPlugins={[remarkGfm, remarkMath, remarkLocalFileLinks]}
          rehypePlugins={[rehypeRaw, [rehypeSanitize, RAW_HTML_SCHEMA], rehypeLifeUpIndex, rehypeHighlight, rehypeKatex]}
          urlTransform={urlTransform}
          components={MARKDOWN_COMPONENTS}
        >
          {markdown}
        </ReactMarkdown>
      </MessageRenderContext.Provider>
    </div>
  );
}
