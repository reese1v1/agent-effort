import fs from 'node:fs';
import path from 'node:path';
import type { ConversationRecord, FileBucket, FileTouchMetrics, TurnRawMetrics } from './types.ts';

interface RawToolCall {
  name?: string;
  args?: Record<string, unknown>;
}

interface RawEntry {
  step_index?: number;
  source?: string;
  type?: string;
  created_at?: string;
  model?: string;
  input_tokens?: number;
  cache_read_tokens?: number;
  output_tokens?: number;
  thinking?: string;
  content?: string;
  error?: unknown;
  exit_code?: number;
  truncated_fields?: string[];
  tool_calls?: RawToolCall[];
}

interface PendingTool {
  name: string;
  filePath?: string;
}

const BLOCK_TAG_PATTERNS = [
  /<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi,
  /<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi,
  /<SYSTEM_MESSAGE>[\s\S]*?<\/SYSTEM_MESSAGE>/gi,
];

const CODE_EXTS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.cjs', '.mjs',
  '.py', '.go', '.rs', '.java', '.kt', '.swift',
  '.cs', '.cpp', '.cc', '.c', '.h', '.hpp',
  '.vue', '.svelte', '.rb', '.php', '.sh', '.ps1', '.sql',
]);

const CONFIG_DOC_EXTS = new Set([
  '.md', '.mdx', '.json', '.jsonc', '.yaml', '.yml',
  '.toml', '.ini', '.xml', '.html', '.htm', '.css', '.scss', '.less', '.svg', '.txt',
]);

const LOW_SIGNAL_NAMES = new Set([
  'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb',
  'cargo.lock', 'poetry.lock', 'gemfile.lock', 'composer.lock',
]);

const HEAVY_CMD_RE =
  /\b(npm|pnpm|yarn|bun)\s+(test|run\s+(build|test|lint|typecheck)|install|ci)\b|\b(tsc|pytest|vitest|jest|cargo\s+(build|test|check)|go\s+(build|test)|mvn|gradle|dotnet\s+(build|test)|make|docker\s+build|esbuild|vite\s+build)\b/i;

const LOW_SIGNAL_DIR_RE = /(?:^|\/)(?:node_modules|dist)\//;
const TEST_DIR_RE = /(?:^|\/)(?:tests|__tests__)\//;

export function safeParseArg(value: unknown): unknown {
  if (typeof value !== 'string') {
    return value;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return value;
  }
  const first = trimmed[0];
  if (first !== '"' && first !== '[' && first !== '{') {
    return value;
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}

export function safeParseTextArg(value: unknown): unknown {
  if (typeof value !== 'string') {
    return value;
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed[0] !== '"') {
    return value;
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return typeof parsed === 'string' ? parsed : value;
  } catch {
    return value;
  }
}

export function classifyFileBucket(filePath: string): FileBucket {
  const normalized = filePath.replace(/\\/g, '/').toLowerCase();
  const base = path.posix.basename(normalized);

  if (
    LOW_SIGNAL_NAMES.has(base) ||
    base.endsWith('.min.js') ||
    base.endsWith('.min.css') ||
    base.endsWith('.map') ||
    LOW_SIGNAL_DIR_RE.test(normalized)
  ) {
    return 'low_signal';
  }

  if (
    /\.(test|spec)\.[^./]+$/.test(base) ||
    /^test_[^/]+\.py$/.test(base) ||
    TEST_DIR_RE.test(normalized)
  ) {
    return 'test';
  }

  const ext = path.posix.extname(base);
  if (CODE_EXTS.has(ext)) {
    return 'code';
  }
  if (CONFIG_DOC_EXTS.has(ext)) {
    return 'config_doc';
  }
  return 'config_doc';
}

export function stripAntigravityTags(raw: string): string {
  let text = raw;
  const reqMatch = text.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
  if (reqMatch) {
    text = reqMatch[1];
  } else {
    text = text.replace(/<\/?USER_REQUEST>/gi, '');
  }
  for (const re of BLOCK_TAG_PATTERNS) {
    text = text.replace(re, '');
  }
  return text.replace(/\r\n/g, '\n').trim();
}

function makePreview(text: string, include: boolean): string {
  if (!include) {
    return '';
  }
  const normalized = stripAntigravityTags(text).replace(/\s+/g, ' ').trim();
  if (normalized.length <= 40) {
    return normalized;
  }
  return `${normalized.slice(0, 40)}…`;
}

function countLines(text: unknown): number {
  if (typeof text !== 'string' || text.length === 0) {
    return 0;
  }
  return text.replace(/\r\n/g, '\n').split('\n').length;
}

function isHeavyCommand(cmd: string): boolean {
  return HEAVY_CMD_RE.test(cmd);
}

function createEmptyTurn(turnIndex: number, entry: RawEntry, includePreview: boolean): TurnRawMetrics {
  const ts = typeof entry.created_at === 'string' ? entry.created_at : new Date().toISOString();
  return {
    turnIndex,
    startedAt: ts,
    endedAt: ts,
    aiDurationSec: 0,
    promptPreview: makePreview(typeof entry.content === 'string' ? entry.content : '', includePreview),
    model: '',
    inputTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
    modelCallCount: 0,
    toolCallCount: 0,
    filesTouched: [],
    uniqueFilesRead: 0,
    readEffectiveKB: 0,
    webSearches: 0,
    browserActions: 0,
    lightCmds: 0,
    heavyCmds: 0,
    commandsFailed: 0,
    editVerifyLoops: 0,
    responseChars: 0,
    thinkingChars: 0,
    subagentCalls: 0,
  };
}

function finalizeTurnDuration(turn: TurnRawMetrics): void {
  const startMs = Date.parse(turn.startedAt);
  const endMs = Date.parse(turn.endedAt);
  if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
    turn.aiDurationSec = Math.round((endMs - startMs) / 1000);
  }
}

function getOrCreateFileTouch(
  map: Map<string, FileTouchMetrics>,
  filePath: string,
): FileTouchMetrics {
  const key = filePath.replace(/\\/g, '/').toLowerCase();
  let touch = map.get(key);
  if (!touch) {
    touch = { bucket: classifyFileBucket(filePath), addedLines: 0, removedLines: 0, editedBlocks: 0 };
    map.set(key, touch);
  }
  return touch;
}

function loadFullContentSizes(transcriptPath: string): Map<number, number> {
  const sizes = new Map<number, number>();
  const fullPath = path.join(path.dirname(transcriptPath), 'transcript_full.jsonl');
  if (!fs.existsSync(fullPath)) {
    return sizes;
  }
  try {
    const content = fs.readFileSync(fullPath, 'utf8');
    for (const line of content.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const entry = JSON.parse(trimmed) as RawEntry;
        if (typeof entry.step_index === 'number' && typeof entry.content === 'string') {
          sizes.set(entry.step_index, Buffer.byteLength(entry.content, 'utf8'));
        }
      } catch {
        continue;
      }
    }
  } catch {
    return sizes;
  }
  return sizes;
}

export function deriveConversationTitle(turns: TurnRawMetrics[], fallbackId = '对话'): string {
  for (const turn of turns) {
    if (turn.promptPreview && turn.promptPreview.trim().length > 0) {
      return turn.promptPreview.trim();
    }
  }
  return `对话 ${fallbackId.slice(0, 8)}`;
}

function readFileSliceSync(filePath: string, startOffset: number, totalSize: number): Buffer {
  const bytesToRead = totalSize - startOffset;
  if (bytesToRead <= 0) {
    return Buffer.alloc(0);
  }
  const fd = fs.openSync(filePath, 'r');
  try {
    const buffer = Buffer.allocUnsafe(bytesToRead);
    let offset = 0;
    while (offset < bytesToRead) {
      const bytesRead = fs.readSync(fd, buffer, offset, bytesToRead - offset, startOffset + offset);
      if (bytesRead === 0) {
        return buffer.subarray(0, offset);
      }
      offset += bytesRead;
    }
    return buffer;
  } finally {
    fs.closeSync(fd);
  }
}

export function parseTranscriptIncremental(
  transcriptPath: string,
  options?: {
    conversationId?: string;
    previous?: ConversationRecord;
    includePromptPreview?: boolean;
  },
): ConversationRecord {
  const stat = fs.statSync(transcriptPath);
  const convId =
    options?.conversationId ??
    options?.previous?.id ??
    path.basename(path.dirname(path.dirname(path.dirname(transcriptPath))));
  const includePreview = options?.includePromptPreview ?? true;
  const previous = options?.previous;

  const canResume =
    previous &&
    previous.transcriptPath === transcriptPath &&
    stat.size >= previous.fileSize &&
    previous.parsedByteOffset >= 0 &&
    previous.parsedByteOffset <= stat.size;

  const startOffset = canResume ? previous.parsedByteOffset : 0;
  const committedTurns: TurnRawMetrics[] =
    canResume && previous.turns.length > 0 ? previous.turns.slice(0, -1) : [];

  const sliceBuf = readFileSliceSync(transcriptPath, startOffset, stat.size);

  let fullSizes: Map<number, number> | null = null;
  const getFullByteLength = (stepIndex: number | undefined, fallbackText: string): number => {
    if (typeof stepIndex !== 'number') {
      return Buffer.byteLength(fallbackText, 'utf8');
    }
    if (!fullSizes) {
      fullSizes = loadFullContentSizes(transcriptPath);
    }
    return fullSizes.get(stepIndex) ?? Buffer.byteLength(fallbackText, 'utf8');
  };

  const turns: TurnRawMetrics[] = [...committedTurns];
  let currentTurn: TurnRawMetrics | null = null;
  let currentTurnStartOffset = startOffset;
  let currentTouchMap = new Map<string, FileTouchMetrics>();
  let currentFilesRead = new Set<string>();
  let pendingTools: PendingTool[] = [];
  let editedSinceLastCmd = false;

  const commitCurrentTurn = () => {
    if (!currentTurn) return;
    currentTurn.filesTouched = [...currentTouchMap.values()];
    currentTurn.uniqueFilesRead = currentFilesRead.size;
    currentTurn.readEffectiveKB = Math.round(currentTurn.readEffectiveKB * 100) / 100;
    finalizeTurnDuration(currentTurn);
    turns.push(currentTurn);
  };

  let cursor = 0;
  let lastValidEndOffset = startOffset;

  while (cursor < sliceBuf.length) {
    const lineStartAbs = startOffset + cursor;
    const nlIdx = sliceBuf.indexOf(0x0a, cursor);
    const hasNewline = nlIdx !== -1;
    const lineEnd = hasNewline ? nlIdx : sliceBuf.length;
    const nextCursor = hasNewline ? nlIdx + 1 : sliceBuf.length;
    const lineStr = sliceBuf.subarray(cursor, lineEnd).toString('utf8').trim();
    cursor = nextCursor;

    if (!lineStr) {
      lastValidEndOffset = startOffset + cursor;
      continue;
    }

    let entry: RawEntry;
    try {
      entry = JSON.parse(lineStr) as RawEntry;
    } catch {
      if (!hasNewline) {
        break;
      }
      lastValidEndOffset = startOffset + cursor;
      continue;
    }

    lastValidEndOffset = startOffset + cursor;

    if (entry.type === 'USER_INPUT' && entry.source === 'USER_EXPLICIT') {
      commitCurrentTurn();
      currentTurnStartOffset = lineStartAbs;
      currentTurn = createEmptyTurn(turns.length, entry, includePreview);
      currentTouchMap = new Map();
      currentFilesRead = new Set();
      pendingTools = [];
      editedSinceLastCmd = false;
      continue;
    }

    if (!currentTurn) {
      continue;
    }

    if (typeof entry.created_at === 'string') {
      currentTurn.endedAt = entry.created_at;
    }

    if (entry.type === 'PLANNER_RESPONSE') {
      currentTurn.modelCallCount += 1;
      if (typeof entry.model === 'string' && entry.model) {
        currentTurn.model = entry.model;
      }
      currentTurn.inputTokens += Number(entry.input_tokens || 0);
      currentTurn.cacheReadTokens += Number(entry.cache_read_tokens || 0);
      currentTurn.outputTokens += Number(entry.output_tokens || 0);
      if (typeof entry.thinking === 'string') {
        currentTurn.thinkingChars += entry.thinking.length;
      }
      if (typeof entry.content === 'string') {
        currentTurn.responseChars += entry.content.length;
      }

      const calls = Array.isArray(entry.tool_calls) ? entry.tool_calls : [];
      pendingTools = [];
      for (const tc of calls) {
        if (!tc || typeof tc !== 'object') {
          continue;
        }
        const name = typeof tc.name === 'string' ? tc.name : '';
        const args = tc.args ?? {};
        currentTurn.toolCallCount += 1;

        if (name === 'read_file' || name === 'view_file') {
          const p = safeParseTextArg(args.Path ?? args.AbsolutePath);
          const filePath = typeof p === 'string' ? p : '';
          pendingTools.push({ name, filePath });
          continue;
        }

        if (name === 'write_file' || name === 'write_to_file') {
          const p = safeParseTextArg(args.Path ?? args.TargetFile);
          const filePath = typeof p === 'string' ? p : 'unknown';
          const content = safeParseTextArg(args.Content ?? args.CodeContent);
          const touch = getOrCreateFileTouch(currentTouchMap, filePath);
          touch.addedLines += countLines(content);
          touch.editedBlocks += 1;
          editedSinceLastCmd = true;
          pendingTools.push({ name, filePath });
          continue;
        }

        if (name === 'edit_file' || name === 'replace_file_content' || name === 'multi_replace_file_content') {
          const p = safeParseTextArg(args.Path ?? args.TargetFile);
          const filePath = typeof p === 'string' ? p : 'unknown';
          const touch = getOrCreateFileTouch(currentTouchMap, filePath);
          const editsRaw = safeParseArg(args.Edits ?? args.ReplacementChunks);
          if (Array.isArray(editsRaw)) {
            for (const item of editsRaw) {
              if (item && typeof item === 'object') {
                const rec = item as Record<string, unknown>;
                touch.addedLines += countLines(safeParseTextArg(rec.Replacement ?? rec.ReplacementContent));
                touch.removedLines += countLines(safeParseTextArg(rec.Target ?? rec.TargetContent));
                touch.editedBlocks += 1;
              }
            }
          } else {
            touch.addedLines += countLines(safeParseTextArg(args.Replacement ?? args.ReplacementContent));
            touch.removedLines += countLines(safeParseTextArg(args.Target ?? args.TargetContent));
            touch.editedBlocks += 1;
          }
          editedSinceLastCmd = true;
          pendingTools.push({ name, filePath });
          continue;
        }

        if (name === 'run_command') {
          const cmd = String(safeParseTextArg(args.CommandLine) ?? '');
          if (isHeavyCommand(cmd)) {
            currentTurn.heavyCmds += 1;
          } else {
            currentTurn.lightCmds += 1;
          }
          if (editedSinceLastCmd) {
            currentTurn.editVerifyLoops += 1;
            editedSinceLastCmd = false;
          }
          pendingTools.push({ name });
          continue;
        }

        if (name === 'search_web' || name === 'web_search') {
          currentTurn.webSearches += 1;
          pendingTools.push({ name });
          continue;
        }

        if (name === 'invoke_subagent' || name === 'run_workflow') {
          currentTurn.subagentCalls += 1;
          const typeName = String(safeParseTextArg(args.TypeName) ?? '').toLowerCase();
          if (typeName === 'browser') {
            currentTurn.browserActions += 1;
          }
          pendingTools.push({ name });
          continue;
        }

        pendingTools.push({ name });
      }
      continue;
    }

    if (entry.type === 'ERROR_MESSAGE') {
      const matched = pendingTools.shift();
      if (matched && matched.name === 'run_command') {
        currentTurn.commandsFailed += 1;
      }
      continue;
    }

    if (entry.type === 'GENERIC') {
      const matched = pendingTools.shift();
      const rawContent = typeof entry.content === 'string' ? entry.content : '';
      const isTruncated =
        Array.isArray(entry.truncated_fields) && entry.truncated_fields.includes('content');

      if (matched && (matched.name === 'read_file' || matched.name === 'view_file')) {
        const bytes = isTruncated
          ? getFullByteLength(entry.step_index, rawContent)
          : Buffer.byteLength(rawContent, 'utf8');
        const key = (matched.filePath ?? '').replace(/\\/g, '/').toLowerCase();
        const factor = key && currentFilesRead.has(key) ? 0.25 : 1.0;
        if (key) {
          currentFilesRead.add(key);
        }
        currentTurn.readEffectiveKB += (bytes / 1024) * factor;
      }

      if (matched && matched.name === 'run_command') {
        const failed =
          (typeof entry.exit_code === 'number' && entry.exit_code !== 0) ||
          Boolean(entry.error);
        if (failed) {
          currentTurn.commandsFailed += 1;
        }
      }
    }
  }

  commitCurrentTurn();

  const updatedAt =
    turns.length > 0 ? turns[turns.length - 1].endedAt : new Date(stat.mtimeMs).toISOString();
  const parsedByteOffset = currentTurn ? currentTurnStartOffset : lastValidEndOffset;

  return {
    id: convId,
    title: deriveConversationTitle(turns, convId),
    transcriptPath,
    fileSize: stat.size,
    mtimeMs: stat.mtimeMs,
    parsedByteOffset,
    updatedAt,
    turns,
  };
}
