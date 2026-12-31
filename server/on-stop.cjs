"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// src/on-stop.ts
var import_node_fs3 = __toESM(require("node:fs"), 1);

// src/store.ts
var import_node_fs2 = __toESM(require("node:fs"), 1);
var import_node_os = __toESM(require("node:os"), 1);
var import_node_path2 = __toESM(require("node:path"), 1);

// src/parser.ts
var import_node_fs = __toESM(require("node:fs"), 1);
var import_node_path = __toESM(require("node:path"), 1);
var BLOCK_TAG_PATTERNS = [
  /<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi,
  /<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi,
  /<SYSTEM_MESSAGE>[\s\S]*?<\/SYSTEM_MESSAGE>/gi
];
var CODE_EXTS = /* @__PURE__ */ new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".cjs",
  ".mjs",
  ".py",
  ".go",
  ".rs",
  ".java",
  ".kt",
  ".swift",
  ".cs",
  ".cpp",
  ".cc",
  ".c",
  ".h",
  ".hpp",
  ".vue",
  ".svelte",
  ".rb",
  ".php",
  ".sh",
  ".ps1",
  ".sql"
]);
var CONFIG_DOC_EXTS = /* @__PURE__ */ new Set([
  ".md",
  ".mdx",
  ".json",
  ".jsonc",
  ".yaml",
  ".yml",
  ".toml",
  ".ini",
  ".xml",
  ".html",
  ".htm",
  ".css",
  ".scss",
  ".less",
  ".svg",
  ".txt"
]);
var LOW_SIGNAL_NAMES = /* @__PURE__ */ new Set([
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lockb",
  "cargo.lock",
  "poetry.lock",
  "gemfile.lock",
  "composer.lock"
]);
var HEAVY_CMD_RE = /\b(npm|pnpm|yarn|bun)\s+(test|run\s+(build|test|lint|typecheck)|install|ci)\b|\b(tsc|pytest|vitest|jest|cargo\s+(build|test|check)|go\s+(build|test)|mvn|gradle|dotnet\s+(build|test)|make|docker\s+build|esbuild|vite\s+build)\b/i;
var LOW_SIGNAL_DIR_RE = /(?:^|\/)(?:node_modules|dist)\//;
var TEST_DIR_RE = /(?:^|\/)(?:tests|__tests__)\//;
function safeParseArg(value) {
  if (typeof value !== "string") {
    return value;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return value;
  }
  const first = trimmed[0];
  if (first !== '"' && first !== "[" && first !== "{") {
    return value;
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}
function safeParseTextArg(value) {
  if (typeof value !== "string") {
    return value;
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed[0] !== '"') {
    return value;
  }
  try {
    const parsed = JSON.parse(trimmed);
    return typeof parsed === "string" ? parsed : value;
  } catch {
    return value;
  }
}
function classifyFileBucket(filePath) {
  const normalized = filePath.replace(/\\/g, "/").toLowerCase();
  const base = import_node_path.default.posix.basename(normalized);
  if (LOW_SIGNAL_NAMES.has(base) || base.endsWith(".min.js") || base.endsWith(".min.css") || base.endsWith(".map") || LOW_SIGNAL_DIR_RE.test(normalized)) {
    return "low_signal";
  }
  if (/\.(test|spec)\.[^./]+$/.test(base) || /^test_[^/]+\.py$/.test(base) || TEST_DIR_RE.test(normalized)) {
    return "test";
  }
  const ext = import_node_path.default.posix.extname(base);
  if (CODE_EXTS.has(ext)) {
    return "code";
  }
  if (CONFIG_DOC_EXTS.has(ext)) {
    return "config_doc";
  }
  return "config_doc";
}
function stripAntigravityTags(raw) {
  let text = raw;
  const reqMatch = text.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
  if (reqMatch) {
    text = reqMatch[1];
  } else {
    text = text.replace(/<\/?USER_REQUEST>/gi, "");
  }
  for (const re of BLOCK_TAG_PATTERNS) {
    text = text.replace(re, "");
  }
  return text.replace(/\r\n/g, "\n").trim();
}
function makePreview(text, include) {
  if (!include) {
    return "";
  }
  const normalized = stripAntigravityTags(text).replace(/\s+/g, " ").trim();
  if (normalized.length <= 40) {
    return normalized;
  }
  return `${normalized.slice(0, 40)}\u2026`;
}
function countLines(text) {
  if (typeof text !== "string" || text.length === 0) {
    return 0;
  }
  return text.replace(/\r\n/g, "\n").split("\n").length;
}
function isHeavyCommand(cmd) {
  return HEAVY_CMD_RE.test(cmd);
}
function createEmptyTurn(turnIndex, entry, includePreview) {
  const ts = typeof entry.created_at === "string" ? entry.created_at : (/* @__PURE__ */ new Date()).toISOString();
  return {
    turnIndex,
    startedAt: ts,
    endedAt: ts,
    aiDurationSec: 0,
    promptPreview: makePreview(typeof entry.content === "string" ? entry.content : "", includePreview),
    model: "",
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
    subagentCalls: 0
  };
}
function finalizeTurnDuration(turn) {
  const startMs = Date.parse(turn.startedAt);
  const endMs = Date.parse(turn.endedAt);
  if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
    turn.aiDurationSec = Math.round((endMs - startMs) / 1e3);
  }
}
function getOrCreateFileTouch(map, filePath) {
  const key = filePath.replace(/\\/g, "/").toLowerCase();
  let touch = map.get(key);
  if (!touch) {
    touch = { bucket: classifyFileBucket(filePath), addedLines: 0, removedLines: 0, editedBlocks: 0 };
    map.set(key, touch);
  }
  return touch;
}
function loadFullContentSizes(transcriptPath) {
  const sizes = /* @__PURE__ */ new Map();
  const fullPath = import_node_path.default.join(import_node_path.default.dirname(transcriptPath), "transcript_full.jsonl");
  if (!import_node_fs.default.existsSync(fullPath)) {
    return sizes;
  }
  try {
    const content = import_node_fs.default.readFileSync(fullPath, "utf8");
    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const entry = JSON.parse(trimmed);
        if (typeof entry.step_index === "number" && typeof entry.content === "string") {
          sizes.set(entry.step_index, Buffer.byteLength(entry.content, "utf8"));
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
function deriveConversationTitle(turns, fallbackId = "\u5BF9\u8BDD") {
  for (const turn of turns) {
    if (turn.promptPreview && turn.promptPreview.trim().length > 0) {
      return turn.promptPreview.trim();
    }
  }
  return `\u5BF9\u8BDD ${fallbackId.slice(0, 8)}`;
}
function readFileSliceSync(filePath, startOffset, totalSize) {
  const bytesToRead = totalSize - startOffset;
  if (bytesToRead <= 0) {
    return Buffer.alloc(0);
  }
  const fd = import_node_fs.default.openSync(filePath, "r");
  try {
    const buffer = Buffer.allocUnsafe(bytesToRead);
    let offset = 0;
    while (offset < bytesToRead) {
      const bytesRead = import_node_fs.default.readSync(fd, buffer, offset, bytesToRead - offset, startOffset + offset);
      if (bytesRead === 0) {
        return buffer.subarray(0, offset);
      }
      offset += bytesRead;
    }
    return buffer;
  } finally {
    import_node_fs.default.closeSync(fd);
  }
}
function parseTranscriptIncremental(transcriptPath, options) {
  const stat = import_node_fs.default.statSync(transcriptPath);
  const convId = options?.conversationId ?? options?.previous?.id ?? import_node_path.default.basename(import_node_path.default.dirname(import_node_path.default.dirname(import_node_path.default.dirname(transcriptPath))));
  const includePreview = options?.includePromptPreview ?? true;
  const previous = options?.previous;
  const canResume = previous && previous.transcriptPath === transcriptPath && stat.size >= previous.fileSize && previous.parsedByteOffset >= 0 && previous.parsedByteOffset <= stat.size;
  const startOffset = canResume ? previous.parsedByteOffset : 0;
  const committedTurns = canResume && previous.turns.length > 0 ? previous.turns.slice(0, -1) : [];
  const sliceBuf = readFileSliceSync(transcriptPath, startOffset, stat.size);
  let fullSizes = null;
  const getFullByteLength = (stepIndex, fallbackText) => {
    if (typeof stepIndex !== "number") {
      return Buffer.byteLength(fallbackText, "utf8");
    }
    if (!fullSizes) {
      fullSizes = loadFullContentSizes(transcriptPath);
    }
    return fullSizes.get(stepIndex) ?? Buffer.byteLength(fallbackText, "utf8");
  };
  const turns = [...committedTurns];
  let currentTurn = null;
  let currentTurnStartOffset = startOffset;
  let currentTouchMap = /* @__PURE__ */ new Map();
  let currentFilesRead = /* @__PURE__ */ new Set();
  let pendingTools = [];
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
    const nlIdx = sliceBuf.indexOf(10, cursor);
    const hasNewline = nlIdx !== -1;
    const lineEnd = hasNewline ? nlIdx : sliceBuf.length;
    const nextCursor = hasNewline ? nlIdx + 1 : sliceBuf.length;
    const lineStr = sliceBuf.subarray(cursor, lineEnd).toString("utf8").trim();
    cursor = nextCursor;
    if (!lineStr) {
      lastValidEndOffset = startOffset + cursor;
      continue;
    }
    let entry;
    try {
      entry = JSON.parse(lineStr);
    } catch {
      if (!hasNewline) {
        break;
      }
      lastValidEndOffset = startOffset + cursor;
      continue;
    }
    lastValidEndOffset = startOffset + cursor;
    if (entry.type === "USER_INPUT" && entry.source === "USER_EXPLICIT") {
      commitCurrentTurn();
      currentTurnStartOffset = lineStartAbs;
      currentTurn = createEmptyTurn(turns.length, entry, includePreview);
      currentTouchMap = /* @__PURE__ */ new Map();
      currentFilesRead = /* @__PURE__ */ new Set();
      pendingTools = [];
      editedSinceLastCmd = false;
      continue;
    }
    if (!currentTurn) {
      continue;
    }
    if (typeof entry.created_at === "string") {
      currentTurn.endedAt = entry.created_at;
    }
    if (entry.type === "PLANNER_RESPONSE") {
      currentTurn.modelCallCount += 1;
      if (typeof entry.model === "string" && entry.model) {
        currentTurn.model = entry.model;
      }
      currentTurn.inputTokens += Number(entry.input_tokens || 0);
      currentTurn.cacheReadTokens += Number(entry.cache_read_tokens || 0);
      currentTurn.outputTokens += Number(entry.output_tokens || 0);
      if (typeof entry.thinking === "string") {
        currentTurn.thinkingChars += entry.thinking.length;
      }
      if (typeof entry.content === "string") {
        currentTurn.responseChars += entry.content.length;
      }
      const calls = Array.isArray(entry.tool_calls) ? entry.tool_calls : [];
      pendingTools = [];
      for (const tc of calls) {
        if (!tc || typeof tc !== "object") {
          continue;
        }
        const name = typeof tc.name === "string" ? tc.name : "";
        const args = tc.args ?? {};
        currentTurn.toolCallCount += 1;
        if (name === "read_file" || name === "view_file") {
          const p = safeParseTextArg(args.Path ?? args.AbsolutePath);
          const filePath = typeof p === "string" ? p : "";
          pendingTools.push({ name, filePath });
          continue;
        }
        if (name === "write_file" || name === "write_to_file") {
          const p = safeParseTextArg(args.Path ?? args.TargetFile);
          const filePath = typeof p === "string" ? p : "unknown";
          const content = safeParseTextArg(args.Content ?? args.CodeContent);
          const touch = getOrCreateFileTouch(currentTouchMap, filePath);
          touch.addedLines += countLines(content);
          touch.editedBlocks += 1;
          editedSinceLastCmd = true;
          pendingTools.push({ name, filePath });
          continue;
        }
        if (name === "edit_file" || name === "replace_file_content" || name === "multi_replace_file_content") {
          const p = safeParseTextArg(args.Path ?? args.TargetFile);
          const filePath = typeof p === "string" ? p : "unknown";
          const touch = getOrCreateFileTouch(currentTouchMap, filePath);
          const editsRaw = safeParseArg(args.Edits ?? args.ReplacementChunks);
          if (Array.isArray(editsRaw)) {
            for (const item of editsRaw) {
              if (item && typeof item === "object") {
                const rec = item;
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
        if (name === "run_command") {
          const cmd = String(safeParseTextArg(args.CommandLine) ?? "");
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
        if (name === "search_web" || name === "web_search") {
          currentTurn.webSearches += 1;
          pendingTools.push({ name });
          continue;
        }
        if (name === "invoke_subagent" || name === "run_workflow") {
          currentTurn.subagentCalls += 1;
          const typeName = String(safeParseTextArg(args.TypeName) ?? "").toLowerCase();
          if (typeName === "browser") {
            currentTurn.browserActions += 1;
          }
          pendingTools.push({ name });
          continue;
        }
        pendingTools.push({ name });
      }
      continue;
    }
    if (entry.type === "ERROR_MESSAGE") {
      const matched = pendingTools.shift();
      if (matched && matched.name === "run_command") {
        currentTurn.commandsFailed += 1;
      }
      continue;
    }
    if (entry.type === "GENERIC") {
      const matched = pendingTools.shift();
      const rawContent = typeof entry.content === "string" ? entry.content : "";
      const isTruncated = Array.isArray(entry.truncated_fields) && entry.truncated_fields.includes("content");
      if (matched && (matched.name === "read_file" || matched.name === "view_file")) {
        const bytes = isTruncated ? getFullByteLength(entry.step_index, rawContent) : Buffer.byteLength(rawContent, "utf8");
        const key = (matched.filePath ?? "").replace(/\\/g, "/").toLowerCase();
        const factor = key && currentFilesRead.has(key) ? 0.25 : 1;
        if (key) {
          currentFilesRead.add(key);
        }
        currentTurn.readEffectiveKB += bytes / 1024 * factor;
      }
      if (matched && matched.name === "run_command") {
        const failed = typeof entry.exit_code === "number" && entry.exit_code !== 0 || Boolean(entry.error);
        if (failed) {
          currentTurn.commandsFailed += 1;
        }
      }
    }
  }
  commitCurrentTurn();
  const updatedAt = turns.length > 0 ? turns[turns.length - 1].endedAt : new Date(stat.mtimeMs).toISOString();
  const parsedByteOffset = currentTurn ? currentTurnStartOffset : lastValidEndOffset;
  return {
    id: convId,
    title: deriveConversationTitle(turns, convId),
    transcriptPath,
    fileSize: stat.size,
    mtimeMs: stat.mtimeMs,
    parsedByteOffset,
    updatedAt,
    turns
  };
}

// src/presets.ts
var PRESETS = [
  {
    id: "rookie",
    emoji: "\u{1F423}",
    label: "\u65B0\u624B\u83DC\u9E1F",
    tagline: "\u8FB9\u67E5\u6587\u6863\u8FB9\u8E29\u5751\uFF0C\u4FEE\u4E2A\u5C0F\u9519\u4E5F\u8981\u6298\u817E\u534A\u5929",
    multipliers: { coding: 2.2, reading: 2.5, debug: 3.2, writing: 1.8 }
  },
  {
    id: "normal",
    emoji: "\u{1F9D1}\u200D\u{1F4BB}",
    label: "\u666E\u901A\u5DE5\u7A0B\u5E08",
    tagline: "\u57FA\u51C6\u7EBF\uFF0C\u6309\u5E38\u89C4\u719F\u7EC3\u5F00\u53D1\u8005\u8282\u594F\u4F30\u7B97",
    multipliers: { coding: 1, reading: 1, debug: 1, writing: 1 }
  },
  {
    id: "senior",
    emoji: "\u{1F9E0}",
    label: "\u9AD8\u7EA7\u5DE5\u7A0B\u5E08",
    tagline: "\u4E00\u773C\u6293\u91CD\u70B9\u3001\u9605\u8BFB\u5FEB\u3001\u5F88\u5C11\u53CD\u590D\u8BD5\u9519",
    multipliers: { coding: 0.62, reading: 0.55, debug: 0.48, writing: 0.68 }
  },
  {
    id: "god",
    emoji: "\u26A1",
    label: "\u5927\u795E",
    tagline: "\u952E\u76D8\u5192\u70DF\u3001\u76F4\u89C9\u5B9A\u4F4D\u6839\u56E0\u3001\u964D\u7EF4\u6253\u51FB",
    multipliers: { coding: 0.34, reading: 0.28, debug: 0.24, writing: 0.42 }
  },
  {
    id: "custom",
    emoji: "\u{1F39B}\uFE0F",
    label: "\u81EA\u5B9A\u4E49",
    tagline: "\u6ED1\u5757\u81EA\u7531\u5FAE\u8C03\u5404\u7EF4\u5EA6\u7CFB\u6570",
    multipliers: { coding: 1, reading: 1, debug: 1, writing: 1 }
  }
];
var DEFAULT_DAILY_RATES = {
  rookie: 400,
  normal: 1e3,
  senior: 1800,
  god: 3200,
  custom: 1200
};
var DEFAULT_SETTINGS = {
  activePreset: "normal",
  customMultipliers: { coding: 1, reading: 1, debug: 1, writing: 1 },
  dailyRates: { ...DEFAULT_DAILY_RATES },
  showSalaryEstimate: true,
  showFunComparisons: true,
  includePromptPreview: true,
  includeSubagentEffort: false
};
var VALID_PRESET_IDS = new Set(PRESETS.map((p) => p.id));
function clampMultiplier(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return 1;
  }
  const clamped = Math.min(5, Math.max(0.1, value));
  return Math.round(clamped * 100) / 100;
}
function normalizeMultipliers(input, fallback = DEFAULT_SETTINGS.customMultipliers) {
  return {
    coding: clampMultiplier(input?.coding ?? fallback.coding),
    reading: clampMultiplier(input?.reading ?? fallback.reading),
    debug: clampMultiplier(input?.debug ?? fallback.debug),
    writing: clampMultiplier(input?.writing ?? fallback.writing)
  };
}
function clampDailyRate(value, fallback = DEFAULT_DAILY_RATES.normal) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.round(Math.min(1e5, Math.max(0, value)));
}
function normalizeDailyRates(input) {
  return {
    rookie: clampDailyRate(input?.rookie ?? DEFAULT_DAILY_RATES.rookie, DEFAULT_DAILY_RATES.rookie),
    normal: clampDailyRate(input?.normal ?? DEFAULT_DAILY_RATES.normal, DEFAULT_DAILY_RATES.normal),
    senior: clampDailyRate(input?.senior ?? DEFAULT_DAILY_RATES.senior, DEFAULT_DAILY_RATES.senior),
    god: clampDailyRate(input?.god ?? DEFAULT_DAILY_RATES.god, DEFAULT_DAILY_RATES.god),
    custom: clampDailyRate(input?.custom ?? DEFAULT_DAILY_RATES.custom, DEFAULT_DAILY_RATES.custom)
  };
}
function normalizeSettings(input) {
  const activePreset = input?.activePreset && VALID_PRESET_IDS.has(input.activePreset) ? input.activePreset : DEFAULT_SETTINGS.activePreset;
  return {
    activePreset,
    customMultipliers: normalizeMultipliers(input?.customMultipliers),
    dailyRates: normalizeDailyRates(input?.dailyRates),
    showSalaryEstimate: typeof input?.showSalaryEstimate === "boolean" ? input.showSalaryEstimate : DEFAULT_SETTINGS.showSalaryEstimate,
    showFunComparisons: typeof input?.showFunComparisons === "boolean" ? input.showFunComparisons : DEFAULT_SETTINGS.showFunComparisons,
    includePromptPreview: typeof input?.includePromptPreview === "boolean" ? input.includePromptPreview : DEFAULT_SETTINGS.includePromptPreview,
    includeSubagentEffort: typeof input?.includeSubagentEffort === "boolean" ? input.includeSubagentEffort : DEFAULT_SETTINGS.includeSubagentEffort
  };
}

// src/store.ts
var STATS_FILE = "stats.json";
var SETTINGS_FILE = "settings.json";
function sleepSync(ms) {
  const buf = new SharedArrayBuffer(4);
  const arr = new Int32Array(buf);
  Atomics.wait(arr, 0, 0, ms);
}
function defaultDataDir() {
  return process.env.PLUGIN_DATA || import_node_path2.default.join(import_node_os.default.homedir(), ".gemini", "antigravity", "plugin-data", "agent-effort");
}
function atomicWriteFileSync(targetPath, content, options) {
  import_node_fs2.default.mkdirSync(import_node_path2.default.dirname(targetPath), { recursive: true });
  const renameFn = options?.renameFn ?? import_node_fs2.default.renameSync;
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  let lastErr;
  try {
    import_node_fs2.default.writeFileSync(tmpPath, content, "utf8");
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        renameFn(tmpPath, targetPath);
        return;
      } catch (err) {
        lastErr = err;
        const code = err?.code;
        if ((code === "EPERM" || code === "EBUSY" || code === "EACCES") && attempt < 2) {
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
    import_node_fs2.default.unlinkSync(tmpPath);
  } catch {
  }
  throw lastErr;
}
function cloneDefaultSettings() {
  return {
    ...DEFAULT_SETTINGS,
    customMultipliers: { ...DEFAULT_SETTINGS.customMultipliers },
    dailyRates: { ...DEFAULT_SETTINGS.dailyRates }
  };
}
function loadSettings(dataDir) {
  const filePath = import_node_path2.default.join(dataDir, SETTINGS_FILE);
  if (!import_node_fs2.default.existsSync(filePath)) {
    return cloneDefaultSettings();
  }
  try {
    const parsed = JSON.parse(import_node_fs2.default.readFileSync(filePath, "utf8"));
    return normalizeSettings(parsed);
  } catch {
    return cloneDefaultSettings();
  }
}
function loadStore(dataDir) {
  const filePath = import_node_path2.default.join(dataDir, STATS_FILE);
  if (!import_node_fs2.default.existsSync(filePath)) {
    return { version: 1, conversations: {} };
  }
  try {
    const parsed = JSON.parse(import_node_fs2.default.readFileSync(filePath, "utf8"));
    if (parsed && parsed.version === 1 && parsed.conversations && typeof parsed.conversations === "object" && !Array.isArray(parsed.conversations)) {
      return { version: 1, conversations: parsed.conversations };
    }
    return { version: 1, conversations: {} };
  } catch {
    return { version: 1, conversations: {} };
  }
}
function saveStore(dataDir, store) {
  atomicWriteFileSync(import_node_path2.default.join(dataDir, STATS_FILE), JSON.stringify(store));
}
function updateConversationFromTranscript(dataDir, transcriptPath, conversationId) {
  if (!transcriptPath || !import_node_fs2.default.existsSync(transcriptPath)) {
    return null;
  }
  const settings = loadSettings(dataDir);
  const store = loadStore(dataDir);
  const stat = import_node_fs2.default.statSync(transcriptPath);
  const convId = conversationId || import_node_path2.default.basename(import_node_path2.default.dirname(import_node_path2.default.dirname(import_node_path2.default.dirname(transcriptPath))));
  const prev = store.conversations[convId];
  if (prev && prev.fileSize === stat.size && prev.mtimeMs === stat.mtimeMs) {
    return prev;
  }
  const record = parseTranscriptIncremental(transcriptPath, {
    conversationId: convId,
    previous: prev,
    includePromptPreview: settings.includePromptPreview
  });
  store.conversations[convId] = record;
  saveStore(dataDir, store);
  return record;
}

// src/on-stop.ts
function main() {
  try {
    const raw = import_node_fs3.default.readFileSync(0, "utf8").trim();
    if (raw) {
      const payload = JSON.parse(raw);
      if (payload.transcriptPath) {
        updateConversationFromTranscript(
          defaultDataDir(),
          payload.transcriptPath,
          payload.conversationId
        );
      }
    }
  } catch {
  }
  process.stdout.write("{}\n");
}
main();
