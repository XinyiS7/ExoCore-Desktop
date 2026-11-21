import { afterEach, describe, expect, it, vi } from 'vitest';
import { collectMessage, collectSource, CollectionApiError } from '../features/collection/api';
import { installFetch, jsonResponse } from './helpers';

describe('V4 Collection API adapter (Issue #32 Step 1B)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('posts to /api/collection/items/ preserving trailing slash and canonical content verbatim', async () => {
    const rawContent = '  First line with leading space\n\nSecond line with trailing space   ';
    let capturedBody = null as Record<string, unknown> | null;

    const { calls } = installFetch([
      {
        test: '/api/collection/items/',
        method: 'POST',
        handler: async (_url, init) => {
          capturedBody = JSON.parse(String(init?.body));
          return jsonResponse(
            {
              id: 7,
              collect_outcome: 'created',
              source: { type: 'message', key: '101' },
            },
            201,
          );
        },
      },
    ]);

    const result = await collectMessage({
      messageId: 101,
      content: rawContent,
      context: '  my note for alicia  ',
    });

    expect(calls).toHaveLength(1);
    expect(calls[0].url.pathname).toBe('/api/collection/items/');
    expect(calls[0].init?.method).toBe('POST');

    // Strict verifications: canonical content MUST NOT be trimmed or rewritten
    expect(capturedBody).toEqual({
      source: {
        type: 'message',
        message_id: 101,
        text: rawContent,
      },
      collection_context: 'my note for alicia',
    });

    expect(result).toEqual({
      id: 7,
      collectOutcome: 'created',
    });
  });

  it('omits collection_context when note is absent or empty whitespace', async () => {
    let capturedBody = null as Record<string, unknown> | null;

    installFetch([
      {
        test: '/api/collection/items/',
        method: 'POST',
        handler: async (_url, init) => {
          capturedBody = JSON.parse(String(init?.body));
          return jsonResponse({
            id: 8,
            collect_outcome: 'created',
          }, 201);
        },
      },
    ]);

    await collectMessage({
      messageId: 202,
      content: 'hello world',
      context: '   ',
    });

    expect(capturedBody).toEqual({
      source: {
        type: 'message',
        message_id: 202,
        text: 'hello world',
      },
    });
    expect(capturedBody?.collection_context).toBeUndefined();
  });

  it('sends trimmed title, description, and collection_context alongside verbatim text', async () => {
    const rawContent = '  Exact message body  ';
    let capturedBody = null as Record<string, unknown> | null;

    installFetch([
      {
        test: '/api/collection/items/',
        method: 'POST',
        handler: async (_url, init) => {
          capturedBody = JSON.parse(String(init?.body));
          return jsonResponse({ id: 21, collect_outcome: 'created' }, 201);
        },
      },
    ]);

    await collectMessage({
      messageId: 203,
      content: rawContent,
      title: '  Train Note  ',
      description: '  Objective summary  ',
      context: '  Loved this phrasing  ',
    });

    expect(capturedBody).toEqual({
      source: {
        type: 'message',
        message_id: 203,
        text: rawContent,
      },
      title: 'Train Note',
      description: 'Objective summary',
      collection_context: 'Loved this phrasing',
    });
  });

  it('omits empty or whitespace-only title and description for messages and sources', async () => {
    const sent: Record<string, unknown>[] = [];

    installFetch([
      {
        test: '/api/collection/items/',
        method: 'POST',
        handler: async (_url, init) => {
          sent.push(JSON.parse(String(init?.body)));
          return jsonResponse({ id: 22, collect_outcome: 'created' }, 201);
        },
      },
    ]);

    await collectMessage({
      messageId: 204,
      content: 'hello',
      title: '   ',
      description: ' \n ',
      context: '',
    });

    await collectSource({
      source: { type: 'assistant_artifact', artifact_id: 9 },
      title: '  Art Title  ',
      description: '   ',
      context: '  Nice audio  ',
    });

    expect(sent[0]).toEqual({
      source: { type: 'message', message_id: 204, text: 'hello' },
    });
    expect('title' in sent[0]).toBe(false);
    expect('description' in sent[0]).toBe(false);
    expect('collection_context' in sent[0]).toBe(false);

    expect(sent[1]).toEqual({
      source: { type: 'assistant_artifact', artifact_id: 9 },
      title: 'Art Title',
      collection_context: 'Nice audio',
    });
    expect('description' in sent[1]).toBe(false);
  });

  it('returns already_collected outcome on repeat collect (HTTP 200)', async () => {
    installFetch([
      {
        test: '/api/collection/items/',
        method: 'POST',
        handler: async () => {
          return jsonResponse({
            id: 9,
            collect_outcome: 'already_collected',
          }, 200);
        },
      },
    ]);

    const result = await collectMessage({
      messageId: 303,
      content: 'existing content',
      context: 'second comment',
    });

    expect(result).toEqual({
      id: 9,
      collectOutcome: 'already_collected',
    });
  });

  it('normalizes backend error and code on failure', async () => {
    installFetch([
      {
        test: '/api/collection/items/',
        method: 'POST',
        handler: async () => {
          return jsonResponse(
            { error: 'Source text does not match message', code: 'source_mismatch' },
            400,
          );
        },
      },
    ]);

    await expect(
      collectMessage({
        messageId: 404,
        content: 'mismatched content',
      }),
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(CollectionApiError);
      const apiErr = err as CollectionApiError;
      expect(apiErr.message).toBe('Source text does not match message');
      expect(apiErr.code).toBe('source_mismatch');
      expect(apiErr.status).toBe(400);
      return true;
    });
  });

  it('fails closed when backend returns a malformed envelope without collect_outcome', async () => {
    installFetch([
      {
        test: '/api/collection/items/',
        method: 'POST',
        handler: async () => {
          return jsonResponse({ id: 1, outcome: 'unknown' }, 200);
        },
      },
    ]);

    await expect(
      collectMessage({
        messageId: 505,
        content: 'some text',
      }),
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(CollectionApiError);
      const apiErr = err as CollectionApiError;
      expect(apiErr.message).toContain('collect_outcome');
      return true;
    });
  });

  it.each([
    ['string', '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d'],
    ['decimal', 1.5],
    ['NaN', Number.NaN],
    ['missing', undefined],
  ])('fails closed when backend returns a non-integer id (%s)', async (_label, id) => {
    installFetch([
      {
        test: '/api/collection/items/',
        method: 'POST',
        handler: async () => {
          return jsonResponse({ id, collect_outcome: 'created' }, 201);
        },
      },
    ]);

    await expect(
      collectMessage({
        messageId: 606,
        content: 'some text',
      }),
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(CollectionApiError);
      const apiErr = err as CollectionApiError;
      expect(apiErr.message).toContain('整数 id');
      return true;
    });
  });
});
