import { describe, expect, it } from 'vitest';
import { normalizeMessageRow, normalizePins } from '../features/chat/api';
import {
  normalizeInlineAuthor,
  normalizeInlineSpeakAttempt,
  normalizeInlineSpeakList,
  speakFailureMessage,
} from '../features/chat/inlineTags/speakContract';
import { parseInlineTags } from '../features/chat/inlineTags/parse';
import type { MessageRow } from '../features/chat/types';

/** #176 C2 — wire normalization of `inline_speaks[]` and the inline-tag authors (contract v2 §9, §11, §12.1). */

const wire = (tag_index: unknown, status: unknown, error_code: unknown, retryable: unknown) => ({
  tag_index,
  status,
  error_code,
  retryable,
});

const row = (over: Partial<MessageRow>): MessageRow => ({
  id: 1,
  role: 'assistant',
  content: '正文还在',
  reasoning_content: null,
  platform: null,
  model_version: null,
  token_count: null,
  index_in_session: 0,
  attachment_ids: [],
  attachments_meta: null,
  created_at: '2026-12-28T10:00:00Z',
  ...over,
});

describe('one inline speak attempt', () => {
  it.each([
    ['rendered', wire(0, 'rendered', null, false), { tagIndex: 0, status: 'rendered', errorCode: null, retryable: false }],
    ['retrying', wire(1, 'retrying', null, false), { tagIndex: 1, status: 'retrying', errorCode: null, retryable: false }],
    ['unrendered', wire(2, 'unrendered', null, true), { tagIndex: 2, status: 'unrendered', errorCode: null, retryable: true }],
    [
      'failed, retryable',
      wire(3, 'failed', 'generation_timeout', true),
      { tagIndex: 3, status: 'failed', errorCode: 'generation_timeout', retryable: true },
    ],
    [
      'failed, not retryable',
      wire(4, 'failed', 'unknown_voice', false),
      { tagIndex: 4, status: 'failed', errorCode: 'unknown_voice', retryable: false },
    ],
  ])('%s is read exactly', (_label, raw, expected) => {
    expect(normalizeInlineSpeakAttempt(raw)).toEqual(expected);
  });

  it.each([
    ['failed without a code', wire(0, 'failed', null, true)],
    ['failed with an empty code', wire(0, 'failed', '', true)],
    ['unrendered with a code', wire(0, 'unrendered', 'generation_timeout', true)],
    ['unrendered but not retryable', wire(0, 'unrendered', null, false)],
    ['rendered but retryable', wire(0, 'rendered', null, true)],
    ['rendered with an empty code', wire(0, 'rendered', '', false)],
    ['retrying but retryable', wire(0, 'retrying', null, true)],
    ['unknown status', wire(0, 'queued', null, false)],
    ['negative index', wire(-1, 'rendered', null, false)],
    ['fractional index', wire(1.5, 'rendered', null, false)],
    ['string index', wire('0', 'rendered', null, false)],
    ['non-boolean retryable', wire(0, 'failed', 'x', 'true')],
    ['not an object', null],
  ])('%s is dropped', (_label, raw) => {
    expect(normalizeInlineSpeakAttempt(raw)).toBeNull();
  });
});

describe('inline_speaks[] on a message', () => {
  it('drops malformed items alone, keeps the first of an index, sorts by index', () => {
    const list = normalizeInlineSpeakList(
      [
        wire(4, 'unrendered', null, true),
        wire(0, 'failed', '', true),
        wire(1, 'rendered', null, false),
        wire(4, 'retrying', null, false),
      ],
      'assistant',
    );
    expect(list.map((item) => [item.tagIndex, item.status])).toEqual([
      [1, 'rendered'],
      [4, 'unrendered'],
    ]);
  });

  it.each(['user', 'system', 'developer'] as const)('a %s row has none', (role) => {
    expect(normalizeInlineSpeakList([wire(0, 'rendered', null, false)], role)).toEqual([]);
  });

  it('a malformed list leaves the message intact; tool errors and speak failures stay apart', () => {
    const broken = normalizeMessageRow(row({ inline_speaks: 'nope' }));
    expect(broken.inlineSpeaks).toEqual([]);
    expect(broken.content).toBe('正文还在');

    const both = normalizeMessageRow(
      row({
        inline_speaks: [wire(0, 'failed', 'synthesis_failed', true)],
        voice_tool_errors: [{ position: 0, error_code: 'runtime_unavailable' }],
      }),
    );
    expect(both.inlineSpeaks?.map((item) => item.errorCode)).toEqual(['synthesis_failed']);
    expect(both.voiceToolErrors?.map((item) => item.errorCode)).toEqual(['runtime_unavailable']);
  });
});

describe('inline-tag authors', () => {
  it.each([
    ['human', 'human'],
    ['user', 'human'],
    ['ai', 'ai'],
    ['assistant', 'ai'],
    ['system', null],
    ['', null],
    [undefined, null],
    [1, null],
  ])('%s → %s', (raw, expected) => {
    expect(normalizeInlineAuthor(raw)).toBe(expected);
  });

  it('pins read new and historical authors; an unknown author drops that pin only', () => {
    const pin = (id: number, author: string) => ({ id, content: `p${id}`, author, created_at: '2026-12-28T10:00:00Z' });
    const pins = normalizePins({
      pins: [pin(1, 'human'), pin(2, 'ai'), pin(3, 'user'), pin(4, 'assistant'), pin(5, 'system')],
    });
    expect(pins.map((item) => [item.id, item.author])).toEqual([
      [1, 'human'],
      [2, 'ai'],
      [3, 'human'],
      [4, 'ai'],
    ]);
  });

  it('an unknown roll owner is still a tag, so later tag indexes do not drift', () => {
    const tags = parseInlineTags('<roll_result expr="1d4" by="ghost" dice="2" total="2"><speak>嗨</speak>').flatMap(
      (segment) => (segment.type === 'tag' ? [[segment.tag.kind, segment.index]] : []),
    );
    expect(tags).toEqual([
      ['roll_result', 0],
      ['speak', 1],
    ]);
  });
});

describe('failure main text (contract §12.1)', () => {
  it.each([
    ['generation_timeout', '语音合成超时，可点击重试'],
    ['runtime_unavailable', '语音服务暂时不可用，请稍后重试'],
    ['engine_unavailable', '语音服务暂时不可用，请稍后重试'],
    ['voice_not_configured', '当前角色未配置可用声线'],
    ['artifact_publish_failed', '音频保存失败，可点击重试'],
    ['speak_content_changed', '消息内容已修改，请重新合成'],
    ['unknown_voice', '语音合成失败，可点击重试'],
    ['toString', '语音合成失败，可点击重试'],
    [null, '语音合成失败，可点击重试'],
  ])('%s', (code, text) => {
    expect(speakFailureMessage(code)).toBe(text);
  });
});
