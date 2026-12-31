import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseTranscriptIncremental } from './parser.ts';
import { DEFAULT_SETTINGS, normalizeSettings } from './presets.ts';
import type { ConversationRecord, PluginSettings, StatsStore } from './types.ts';

const STATS_FILE = 'stats.json';
const SETTINGS_FILE = 'settings.json';

function sleepSync(ms: number): void {
  const buf = new SharedArrayBuffer(4);
  const arr = new Int32Array(buf);
  Atomics.wait(arr, 0, 0, ms);
}

export function defaultDataDir(): string {
  return (
    process.env.PLUGIN_DATA ||
    path.join(os.homedir(), '.gemini', 'antigravity', 'plugin-data', 'agent-effort')
  );
}

export function defaultBrainDir(): string {
  return path.join(os.homedir(), '.gemini', 'antigravity', 'brain');
}

export function atomicWriteFileSync(
  targetPath: string,
  content: string,
  options?: { renameFn?: (src: string, dst: string) => void },
): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const renameFn = options?.renameFn ?? fs.renameSync;
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;

  let lastErr: unknown;
  try {
    fs.writeFileSync(tmpPath, content, 'utf8');
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        renameFn(tmpPath, targetPath);
        return;
      } catch (err) {
        lastErr = err;
        const code = (err as NodeJS.ErrnoException)?.code;
        if ((code === 'EPERM' || code === 'EBUSY' || code === 'EACCES') && attempt < 2) {
          sleepSync(20 * (attempt + 1));
          continue;
        }
        break;
      }
    }
  } catch (err) {
    lastErr = err;
  }

  try {
    fs.unlinkSync(tmpPath);
  } catch {
    // ignore cleanup failure
  }
  throw lastErr;
}

function cloneDefaultSettings(): PluginSettings {
  return {
    ...DEFAULT_SETTINGS,
    customMultipliers: { ...DEFAULT_SETTINGS.customMultipliers },
    dailyRates: { ...DEFAULT_SETTINGS.dailyRates },
  };
}

export function loadSettings(dataDir: string): PluginSettings {
  const filePath = path.join(dataDir, SETTINGS_FILE);
  if (!fs.existsSync(filePath)) {
    return cloneDefaultSettings();
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<PluginSettings>;
    return normalizeSettings(parsed);
  } catch {
    return cloneDefaultSettings();
  }
}

export function saveSettings(dataDir: string, settings: Partial<PluginSettings>): PluginSettings {
  const current = loadSettings(dataDir);
  let mergedMultipliers = current.customMultipliers;
  if (settings.customMultipliers) {
    mergedMultipliers = { ...current.customMultipliers };
    for (const [key, value] of Object.entries(settings.customMultipliers) as Array<
      [keyof PluginSettings['customMultipliers'], number | undefined]
    >) {
      if (value !== undefined) {
        mergedMultipliers[key] = value;
      }
    }
  }
  let mergedRates = current.dailyRates;
  if (settings.dailyRates) {
    mergedRates = { ...current.dailyRates };
    for (const [key, value] of Object.entries(settings.dailyRates) as Array<
      [keyof PluginSettings['dailyRates'], number | undefined]
    >) {
      if (value !== undefined) {
        mergedRates[key] = value;
      }
    }
  }
  const merged = normalizeSettings({
    ...current,
    ...settings,
    customMultipliers: mergedMultipliers,
    dailyRates: mergedRates,
  });
  atomicWriteFileSync(path.join(dataDir, SETTINGS_FILE), JSON.stringify(merged, null, 2));
  return merged;
}

export function loadStore(dataDir: string): StatsStore {
  const filePath = path.join(dataDir, STATS_FILE);
  if (!fs.existsSync(filePath)) {
    return { version: 1, conversations: {} };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<StatsStore>;
    if (
      parsed &&
      parsed.version === 1 &&
      parsed.conversations &&
      typeof parsed.conversations === 'object' &&
      !Array.isArray(parsed.conversations)
    ) {
      return { version: 1, conversations: parsed.conversations };
    }
    return { version: 1, conversations: {} };
  } catch {
    return { version: 1, conversations: {} };
  }
}

export function saveStore(dataDir: string, store: StatsStore): void {
  atomicWriteFileSync(path.join(dataDir, STATS_FILE), JSON.stringify(store));
}

export function updateConversationFromTranscript(
  dataDir: string,
  transcriptPath: string,
  conversationId?: string,
): ConversationRecord | null {
  if (!transcriptPath || !fs.existsSync(transcriptPath)) {
    return null;
  }
  const settings = loadSettings(dataDir);
  const store = loadStore(dataDir);
  const stat = fs.statSync(transcriptPath);
  const convId =
    conversationId || path.basename(path.dirname(path.dirname(path.dirname(transcriptPath))));
  const prev = store.conversations[convId];

  if (prev && prev.fileSize === stat.size && prev.mtimeMs === stat.mtimeMs) {
    return prev;
  }

  const record = parseTranscriptIncremental(transcriptPath, {
    conversationId: convId,
    previous: prev,
    includePromptPreview: settings.includePromptPreview,
  });
  store.conversations[convId] = record;
  saveStore(dataDir, store);
  return record;
}

export function scanAllBrains(
  dataDir: string,
  brainDir: string = defaultBrainDir(),
  options?: { force?: boolean },
): { scanned: number; updated: number; totalConversations: number } {
  if (!fs.existsSync(brainDir)) {
    return { scanned: 0, updated: 0, totalConversations: Object.keys(loadStore(dataDir).conversations).length };
  }

  const settings = loadSettings(dataDir);
  const store = loadStore(dataDir);
  let scanned = 0;
  let updated = 0;

  for (const entry of fs.readdirSync(brainDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const convId = entry.name;
    const transcriptPath = path.join(brainDir, convId, '.system_generated', 'logs', 'transcript.jsonl');
    if (!fs.existsSync(transcriptPath)) continue;

    scanned += 1;
    try {
      const stat = fs.statSync(transcriptPath);
      const prev = store.conversations[convId];
      if (!options?.force && prev && prev.fileSize === stat.size && prev.mtimeMs === stat.mtimeMs) {
        continue;
      }
      store.conversations[convId] = parseTranscriptIncremental(transcriptPath, {
        conversationId: convId,
        previous: options?.force ? undefined : prev,
        includePromptPreview: settings.includePromptPreview,
      });
      updated += 1;
    } catch {
      continue;
    }
  }

  if (updated > 0) {
    saveStore(dataDir, store);
  }
  return {
    scanned,
    updated,
    totalConversations: Object.keys(store.conversations).length,
  };
}
