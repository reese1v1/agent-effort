import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  readSmartTitleOverrides,
  fetchNativeTitles,
  resolveTitleMap,
  applyTitleOverrides,
} from '../src/titles.ts';
import type { StatsStore } from '../src/types.ts';

test('readSmartTitleOverrides extracts aiTitle and ignores missing or corrupt files', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ae-titles-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  assert.equal(readSmartTitleOverrides(path.join(dir, 'nope.json')).size, 0);

  const metaPath = path.join(dir, 'metadata.json');
  fs.writeFileSync(
    metaPath,
    JSON.stringify({
      version: 1,
      items: {
        c1: { aiTitle: '✅ Smart 标题' },
        c2: { aiTitle: '   ' },
        c3: { originalTitle: '无 aiTitle' },
      },
    }),
    'utf8',
  );
  const map = readSmartTitleOverrides(metaPath);
  assert.equal(map.get('c1'), '✅ Smart 标题');
  assert.equal(map.has('c2'), false);
  assert.equal(map.has('c3'), false);

  fs.writeFileSync(metaPath, '{broken', 'utf8');
  assert.equal(readSmartTitleOverrides(metaPath).size, 0);
});

test('fetchNativeTitles paginates ListConversations and prefers annotations.title over state.summary', async () => {
  const calls: Array<{ body: string; headers: Record<string, string> }> = [];
  const fakeFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = String(init?.body ?? '');
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ body, headers });
    const parsed = JSON.parse(body) as { pageToken?: string };
    if (!parsed.pageToken) {
      return new Response(
        JSON.stringify({
          conversations: [
            { id: 'a', annotations: { title: '手动重命名' }, state: { summary: 'fallback a' } },
            { id: 'b', annotations: { title: '' }, state: { summary: 'Summary B' } },
          ],
          nextPageToken: 'page2',
        }),
        { status: 200 },
      );
    }
    return new Response(
      JSON.stringify({
        conversations: [{ id: 'c', annotations: { title: 'Page 2 Title' }, state: {} }],
      }),
      { status: 200 },
    );
  }) as typeof fetch;

  const titles = await fetchNativeTitles({
    address: '127.0.0.1:9999',
    csrfToken: 'tok-123',
    fetchFn: fakeFetch,
  });

  assert.equal(calls.length, 2);
  assert.equal(calls[0].headers['Connect-Protocol-Version'], '1');
  assert.equal(calls[0].headers['x-antigravity-csrf-token'], 'tok-123');
  assert.equal(titles.get('a'), '手动重命名');
  assert.equal(titles.get('b'), 'Summary B');
  assert.equal(titles.get('c'), 'Page 2 Title');
});

test('resolveTitleMap prefers native titles over Smart Title and applyTitleOverrides falls back cleanly', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ae-titles-merge-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const metaPath = path.join(dir, 'metadata.json');
  fs.writeFileSync(
    metaPath,
    JSON.stringify({
      version: 1,
      items: {
        c1: { aiTitle: 'Smart c1' },
        c2: { aiTitle: 'Smart c2' },
      },
    }),
    'utf8',
  );

  const fakeFetch = (async () =>
    new Response(
      JSON.stringify({
        conversations: [{ id: 'c1', annotations: { title: 'Native c1' } }],
      }),
      { status: 200 },
    )) as typeof fetch;

  const map = await resolveTitleMap({
    smartMetaPath: metaPath,
    address: '127.0.0.1:9999',
    csrfToken: 'tok',
    fetchFn: fakeFetch,
  });
  assert.equal(map.get('c1'), 'Native c1');
  assert.equal(map.get('c2'), 'Smart c2');

  const store: StatsStore = {
    version: 1,
    conversations: {
      c1: {
        id: 'c1',
        title: 'Prompt 1',
        transcriptPath: '',
        fileSize: 0,
        mtimeMs: 0,
        parsedByteOffset: 0,
        updatedAt: '2026-12-31T00:00:00Z',
        turns: [],
      },
      c2: {
        id: 'c2',
        title: 'Prompt 2',
        transcriptPath: '',
        fileSize: 0,
        mtimeMs: 0,
        parsedByteOffset: 0,
        updatedAt: '2026-12-31T00:00:00Z',
        turns: [],
      },
      c3: {
        id: 'c3',
        title: 'Prompt 3',
        transcriptPath: '',
        fileSize: 0,
        mtimeMs: 0,
        parsedByteOffset: 0,
        updatedAt: '2026-12-31T00:00:00Z',
        turns: [],
      },
    },
  };

  const overlaid = applyTitleOverrides(store, map);
  assert.equal(overlaid.conversations.c1.title, 'Native c1');
  assert.equal(overlaid.conversations.c2.title, 'Smart c2');
  assert.equal(overlaid.conversations.c3.title, 'Prompt 3');
  // Does not mutate original store
  assert.equal(store.conversations.c1.title, 'Prompt 1');
});
