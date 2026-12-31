import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { StatsStore } from './types.ts';

interface SmartTitleMeta {
  items?: Record<string, { aiTitle?: unknown }>;
}

interface ListConversationsResponse {
  conversations?: Array<{
    id?: string;
    annotations?: { title?: string };
    state?: { summary?: string };
  }>;
  nextPageToken?: string;
}

export function defaultSmartTitleMetaPath(): string {
  return path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'smart-chat-title', 'metadata.json');
}

export function readSmartTitleOverrides(
  metaPath: string = defaultSmartTitleMetaPath(),
): Map<string, string> {
  const result = new Map<string, string>();
  if (!fs.existsSync(metaPath)) {
    return result;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as SmartTitleMeta;
    const items = parsed?.items;
    if (!items || typeof items !== 'object' || Array.isArray(items)) {
      return result;
    }
    for (const [id, item] of Object.entries(items)) {
      const aiTitle = typeof item?.aiTitle === 'string' ? item.aiTitle.trim() : '';
      if (aiTitle) {
        result.set(id, aiTitle);
      }
    }
  } catch {
    return result;
  }
  return result;
}

export async function fetchNativeTitles(options?: {
  address?: string;
  csrfToken?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const rawAddr = (options?.address ?? process.env.ANTIGRAVITY_LS_ADDRESS ?? '').trim();
  const csrfToken = (options?.csrfToken ?? process.env.ANTIGRAVITY_CSRF_TOKEN ?? '').trim();
  if (!rawAddr || !csrfToken) {
    return result;
  }

  const host = rawAddr.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const fetchFn = options?.fetchFn ?? fetch;
  const timeoutMs = options?.timeoutMs ?? 1200;
  let pageToken = '';

  for (let page = 0; page < 10; page++) {
    try {
      const body: { pageSize: number; includeArchived: boolean; pageToken?: string } = {
        pageSize: 100,
        includeArchived: true,
      };
      if (pageToken) {
        body.pageToken = pageToken;
      }
      const resp = await fetchFn(
        `http://${host}/product.v1.ConversationService/ListConversations`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Connect-Protocol-Version': '1',
            'x-antigravity-csrf-token': csrfToken,
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        },
      );
      if (!resp.ok) {
        break;
      }
      const data = (await resp.json()) as ListConversationsResponse;
      for (const conv of data.conversations ?? []) {
        if (!conv?.id) continue;
        const annTitle = typeof conv.annotations?.title === 'string' ? conv.annotations.title.trim() : '';
        const summary = typeof conv.state?.summary === 'string' ? conv.state.summary.trim() : '';
        const chosen = annTitle || summary;
        if (chosen) {
          result.set(conv.id, chosen);
        }
      }
      if (!data.nextPageToken) {
        break;
      }
      pageToken = data.nextPageToken;
    } catch {
      break;
    }
  }

  return result;
}

export async function resolveTitleMap(options?: {
  smartMetaPath?: string;
  address?: string;
  csrfToken?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}): Promise<Map<string, string>> {
  const merged = readSmartTitleOverrides(options?.smartMetaPath);
  const nativeTitles = await fetchNativeTitles({
    address: options?.address,
    csrfToken: options?.csrfToken,
    fetchFn: options?.fetchFn,
    timeoutMs: options?.timeoutMs,
  });
  for (const [id, title] of nativeTitles) {
    merged.set(id, title);
  }
  return merged;
}

export function applyTitleOverrides(store: StatsStore, titles: Map<string, string>): StatsStore {
  if (titles.size === 0) {
    return store;
  }
  const conversations: StatsStore['conversations'] = {};
  for (const [id, conv] of Object.entries(store.conversations)) {
    const override = titles.get(id);
    conversations[id] = override ? { ...conv, title: override } : conv;
  }
  return { version: store.version, conversations };
}
