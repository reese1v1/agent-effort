import fs from 'node:fs';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  aggregateDashboard,
  estimateConversation,
  formatDuration,
  pickFunComparison,
} from './estimator.ts';
import { PRESETS } from './presets.ts';
import {
  defaultBrainDir,
  defaultDataDir,
  loadSettings,
  loadStore,
  saveSettings,
  scanAllBrains,
} from './store.ts';
import {
  applyTitleOverrides,
  defaultSmartTitleMetaPath,
  fetchNativeTitles,
  readSmartTitleOverrides,
} from './titles.ts';
import type {
  ConversationDetailPayload,
  DashboardPayload,
  PluginSettings,
  StatsStore,
} from './types.ts';

export const APP_URI = 'ui://agent-effort/app.html';
const APP_MIME = 'text/html;profile=mcp-app';

export function parseDataDirArg(argv: string[]): string {
  for (const arg of argv) {
    if (arg.startsWith('--data_dir=')) {
      const value = arg.slice('--data_dir='.length).trim();
      return value || defaultDataDir();
    }
  }
  return defaultDataDir();
}

const MAX_MODEL_TURNS = 50;
const MAX_MODEL_CONVERSATIONS = 100;

export const customMultipliersSchema = z.object({
  coding: z.number().finite().min(0.1).max(5),
  reading: z.number().finite().min(0.1).max(5),
  debug: z.number().finite().min(0.1).max(5),
  writing: z.number().finite().min(0.1).max(5),
});

export const dailyRatesSchema = z.object({
  rookie: z.number().finite().min(0).max(100000).optional(),
  normal: z.number().finite().min(0).max(100000).optional(),
  senior: z.number().finite().min(0).max(100000).optional(),
  god: z.number().finite().min(0).max(100000).optional(),
  custom: z.number().finite().min(0).max(100000).optional(),
});

export function trimConversationForModel(
  conv: ConversationDetailPayload | null,
): ConversationDetailPayload | null {
  if (!conv) return null;
  return {
    ...conv,
    turns: conv.turns.slice(0, MAX_MODEL_TURNS),
    availableConversations: [...conv.availableConversations]
      .sort((a, b) => {
        const aHas = a.turnCount > 0 ? 1 : 0;
        const bHas = b.turnCount > 0 ? 1 : 0;
        if (aHas !== bHas) return bHas - aHas;
        return b.updatedAt.localeCompare(a.updatedAt);
      })
      .slice(0, MAX_MODEL_CONVERSATIONS),
  };
}

function trimDashboardForModel(dashboard: DashboardPayload): DashboardPayload {
  if (dashboard.conversations.length <= MAX_MODEL_CONVERSATIONS) {
    return dashboard;
  }
  return {
    ...dashboard,
    conversations: dashboard.conversations.slice(0, MAX_MODEL_CONVERSATIONS),
  };
}

export function loadAppHtml(): string {
  const overridePath = process.env.AGENT_EFFORT_APP_HTML;
  if (overridePath && fs.existsSync(overridePath)) {
    return fs.readFileSync(overridePath, 'utf8');
  }
  const bundledPath = path.join(__dirname, 'app.html');
  if (fs.existsSync(bundledPath)) {
    return fs.readFileSync(bundledPath, 'utf8');
  }
  const fallbackPath = path.resolve(process.cwd(), 'server', 'app.html');
  if (fs.existsSync(fallbackPath)) {
    return fs.readFileSync(fallbackPath, 'utf8');
  }
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>Agent Effort</title></head><body><p>app.html not built yet. Run npm run build.</p></body></html>';
}

export interface EffortService {
  ensureBackfilled(): void;
  refreshTitles(force?: boolean): Promise<void>;
  getDashboard(rangeDays?: 1 | 7 | 30 | 0): DashboardPayload;
  getConversation(conversationId?: string): ConversationDetailPayload | null;
  saveSettings(
    patch: Partial<PluginSettings>,
    rangeDays?: 1 | 7 | 30 | 0,
    conversationId?: string,
  ): {
    settings: PluginSettings;
    dashboard: DashboardPayload;
    conversation: ConversationDetailPayload | null;
  };
  rescanAll(
    rangeDays?: 1 | 7 | 30 | 0,
    conversationId?: string,
  ): {
    scan: { scanned: number; updated: number; totalConversations: number };
    dashboard: DashboardPayload;
    conversation: ConversationDetailPayload | null;
  };
  exportJson(): {
    exportedAt: string;
    settings: PluginSettings;
    summary: Omit<DashboardPayload, 'presets'>;
    conversations: Array<{
      id: string;
      title: string;
      updatedAt: string;
      turnCount: number;
      aiDurationSec: number;
      totalMin: number;
      turns: Array<{
        turnIndex: number;
        startedAt: string;
        endedAt: string;
        aiDurationSec: number;
        promptPreview: string;
        model: string;
        inputTokens: number;
        cacheReadTokens: number;
        outputTokens: number;
        modelCallCount: number;
        toolCallCount: number;
        filesTouched: ConversationDetailPayload['turns'][number]['metrics']['filesTouched'];
        uniqueFilesRead: number;
        readEffectiveKB: number;
        webSearches: number;
        browserActions: number;
        lightCmds: number;
        heavyCmds: number;
        commandsFailed: number;
        editVerifyLoops: number;
        responseChars: number;
        thinkingChars: number;
        subagentCalls: number;
        estimatedTotalMin: number;
      }>;
    }>;
  };
}

export function createEffortService(
  dataDir: string,
  options?: { brainDir?: string; smartMetaPath?: string },
): EffortService {
  const brainDir = options?.brainDir ?? defaultBrainDir();
  const smartMetaPath = options?.smartMetaPath ?? defaultSmartTitleMetaPath();
  let nativeTitleCache = new Map<string, string>();
  let nativeFetchedAt = 0;
  const TITLE_CACHE_TTL_MS = 5000;

  const refreshTitles = async (force = false): Promise<void> => {
    const now = Date.now();
    if (!force && nativeFetchedAt > 0 && now - nativeFetchedAt < TITLE_CACHE_TTL_MS) {
      return;
    }
    const fetched = await fetchNativeTitles();
    if (fetched.size > 0) {
      nativeTitleCache = fetched;
    }
    nativeFetchedAt = now;
  };

  const applyResolvedTitles = (store: StatsStore): StatsStore => {
    const merged = readSmartTitleOverrides(smartMetaPath);
    for (const [id, title] of nativeTitleCache) {
      merged.set(id, title);
    }
    return applyTitleOverrides(store, merged);
  };

  const ensureBackfilledInternal = (): boolean => {
    const store = loadStore(dataDir);
    if (Object.keys(store.conversations).length === 0) {
      scanAllBrains(dataDir, brainDir);
      return true;
    }
    return false;
  };

  const ensureBackfilled = () => {
    ensureBackfilledInternal();
  };

  const getDashboard = (rangeDays: 1 | 7 | 30 | 0 = 7): DashboardPayload => {
    ensureBackfilledInternal();
    const store = applyResolvedTitles(loadStore(dataDir));
    const settings = loadSettings(dataDir);
    return aggregateDashboard(store, settings, rangeDays);
  };

  const getConversation = (conversationId?: string): ConversationDetailPayload | null => {
    const didBackfill = ensureBackfilledInternal();
    let rawStore = loadStore(dataDir);
    if (conversationId && !rawStore.conversations[conversationId] && !didBackfill) {
      scanAllBrains(dataDir, brainDir);
      rawStore = loadStore(dataDir);
    }
    const store = applyResolvedTitles(rawStore);
    const settings = loadSettings(dataDir);
    const all = Object.values(store.conversations).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt),
    );
    if (all.length === 0) {
      return null;
    }
    if (conversationId && !store.conversations[conversationId]) {
      return null;
    }
    const target = conversationId
      ? store.conversations[conversationId]
      : all.find((c) => c.turns.length > 0) ?? all[0];
    const est = estimateConversation(target, settings);

    return {
      id: target.id,
      title: target.title,
      updatedAt: target.updatedAt,
      turnCount: est.turnCount,
      aiDurationSec: est.aiDurationSec,
      total: est.total,
      funComparison: settings.showFunComparisons ? pickFunComparison(est.total.totalMin) : '',
      turns: target.turns
        .map((metrics, idx) => ({ metrics, effort: est.turns[idx] }))
        .reverse(),
      settings,
      presets: PRESETS,
      availableConversations: all.map((c) => ({
        id: c.id,
        title: c.title,
        updatedAt: c.updatedAt,
        turnCount: c.turns.length,
        totalMin: estimateConversation(c, settings).total.totalMin,
      })),
    };
  };

  const saveSettingsAndRefresh = (
    patch: Partial<PluginSettings>,
    rangeDays: 1 | 7 | 30 | 0 = 7,
    conversationId?: string,
  ) => {
    const prev = loadSettings(dataDir);
    const saved = saveSettings(dataDir, patch);
    if (prev.includePromptPreview !== saved.includePromptPreview) {
      scanAllBrains(dataDir, brainDir, { force: true });
    }
    return {
      settings: saved,
      dashboard: getDashboard(rangeDays),
      conversation: getConversation(conversationId),
    };
  };

  const rescanAll = (rangeDays: 1 | 7 | 30 | 0 = 7, conversationId?: string) => {
    const scan = scanAllBrains(dataDir, brainDir);
    return {
      scan,
      dashboard: getDashboard(rangeDays),
      conversation: getConversation(conversationId),
    };
  };

  const exportJson = () => {
    ensureBackfilled();
    const store = applyResolvedTitles(loadStore(dataDir));
    const settings = loadSettings(dataDir);
    const dash = aggregateDashboard(store, settings, 0);
    const { presets: _presets, ...summary } = dash;

    const conversations = Object.values(store.conversations)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((conv) => {
        const est = estimateConversation(conv, settings);
        return {
          id: conv.id,
          title: conv.title,
          updatedAt: conv.updatedAt,
          turnCount: est.turnCount,
          aiDurationSec: est.aiDurationSec,
          totalMin: est.total.totalMin,
          turns: conv.turns.map((m, idx) => ({
            turnIndex: m.turnIndex,
            startedAt: m.startedAt,
            endedAt: m.endedAt,
            aiDurationSec: m.aiDurationSec,
            promptPreview: m.promptPreview,
            model: m.model,
            inputTokens: m.inputTokens,
            cacheReadTokens: m.cacheReadTokens,
            outputTokens: m.outputTokens,
            modelCallCount: m.modelCallCount,
            toolCallCount: m.toolCallCount,
            filesTouched: m.filesTouched,
            uniqueFilesRead: m.uniqueFilesRead,
            readEffectiveKB: m.readEffectiveKB,
            webSearches: m.webSearches,
            browserActions: m.browserActions,
            lightCmds: m.lightCmds,
            heavyCmds: m.heavyCmds,
            commandsFailed: m.commandsFailed,
            editVerifyLoops: m.editVerifyLoops,
            responseChars: m.responseChars,
            thinkingChars: m.thinkingChars,
            subagentCalls: m.subagentCalls,
            estimatedTotalMin: est.turns[idx]?.totalMin ?? 0,
          })),
        };
      });

    return {
      exportedAt: new Date().toISOString(),
      settings,
      summary,
      conversations,
    };
  };

  return {
    ensureBackfilled,
    refreshTitles,
    getDashboard,
    getConversation,
    saveSettings: saveSettingsAndRefresh,
    rescanAll,
    exportJson,
  };
}

function buildTextSummary(
  conv: ConversationDetailPayload | null,
  dashboard: DashboardPayload,
): string {
  const preset =
    PRESETS.find((p) => p.id === dashboard.settings.activePreset) ?? PRESETS[1];
  const lines = [
    `Agent Effort（当前档位：${preset.emoji} ${preset.label}）`,
    `全局累计（近 ${dashboard.rangeDays === 0 ? '全部' : `${dashboard.rangeDays} 天`}）：${formatDuration(dashboard.totals.totalMin)}（${dashboard.conversationCount} 段对话 / ${dashboard.turnCount} 轮，平均约 ${dashboard.totals.speedupRatio}× 加速）`,
  ];
  if (conv) {
    lines.push(
      `最近对话「${conv.title}」：${formatDuration(conv.total.totalMin)}（区间 ${formatDuration(conv.total.minMin)} – ${formatDuration(conv.total.maxMin)}，${conv.turnCount} 轮）`,
    );
  }
  return lines.join('\n');
}

function rangeSchema() {
  return z
    .union([z.literal(1), z.literal(7), z.literal(30), z.literal(0)])
    .optional();
}

export function createMcpServer(dataDir: string): McpServer {
  const service = createEffortService(dataDir);
  const server = new McpServer({
    name: 'agent-effort',
    version: '0.1.0',
  });

  server.registerResource(
    'Agent Effort App',
    APP_URI,
    {
      mimeType: APP_MIME,
      _meta: { ui: { prefersBorder: false } },
    },
    async () => ({
      contents: [
        {
          uri: APP_URI,
          mimeType: APP_MIME,
          text: loadAppHtml(),
        },
      ],
    }),
  );

  server.registerTool(
    'open_effort_panel',
    {
      title: 'Agent Effort',
      description: 'Open the Agent Effort dashboard showing AI workload converted to human-equivalent hours.',
      inputSchema: {
        conversationId: z.string().optional(),
        view: z.enum(['conversation', 'global']).optional(),
        rangeDays: rangeSchema(),
      },
      _meta: {
        ui: { resourceUri: APP_URI },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: 'Agent Effort', hideFloatingComposer: true },
            { type: 'global', title: 'Agent Effort' },
          ],
        },
      },
    },
    async (args) => {
      await service.refreshTitles();
      const rangeDays = args?.rangeDays ?? 7;
      const dashboard = service.getDashboard(rangeDays);
      const conversation = service.getConversation(args?.conversationId);
      const view = args?.view ?? (args?.conversationId ? 'conversation' : 'global');
      return {
        content: [{ type: 'text', text: buildTextSummary(conversation, dashboard) }],
        structuredContent: {
          view,
          dashboard: trimDashboardForModel(dashboard),
          conversation: trimConversationForModel(conversation),
        },
      };
    },
  );

  server.registerTool(
    'get_effort_summary',
    {
      title: 'Get Effort Summary',
      description: 'Return a compact summary of estimated human-equivalent work for the latest or specified conversation.',
      inputSchema: {
        conversationId: z.string().optional(),
      },
      _meta: {
        ui: { resourceUri: APP_URI },
      },
    },
    async (args) => {
      await service.refreshTitles();
      const dashboard = service.getDashboard(7);
      const conversation = service.getConversation(args?.conversationId);
      return {
        content: [{ type: 'text', text: buildTextSummary(conversation, dashboard) }],
        structuredContent: {
          view: 'conversation',
          dashboard: trimDashboardForModel(dashboard),
          conversation: trimConversationForModel(conversation),
        },
      };
    },
  );

  server.registerTool(
    'app_get_dashboard',
    {
      title: 'App: Get Dashboard',
      description: 'App-only tool returning aggregated dashboard data.',
      inputSchema: {
        rangeDays: rangeSchema(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      await service.refreshTitles();
      const dashboard = service.getDashboard(args?.rangeDays ?? 7);
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: { dashboard },
      };
    },
  );

  server.registerTool(
    'app_get_conversation',
    {
      title: 'App: Get Conversation',
      description: 'App-only tool returning per-turn breakdown for a conversation.',
      inputSchema: {
        conversationId: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      await service.refreshTitles();
      const conversation = service.getConversation(args?.conversationId);
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: { conversation },
      };
    },
  );

  server.registerTool(
    'app_save_settings',
    {
      title: 'App: Save Settings',
      description: 'App-only tool persisting preset/multiplier settings and returning refreshed estimates.',
      inputSchema: {
        activePreset: z.enum(['rookie', 'normal', 'senior', 'god', 'custom']).optional(),
        customMultipliers: customMultipliersSchema.optional(),
        dailyRates: dailyRatesSchema.optional(),
        showSalaryEstimate: z.boolean().optional(),
        showFunComparisons: z.boolean().optional(),
        includePromptPreview: z.boolean().optional(),
        includeSubagentEffort: z.boolean().optional(),
        rangeDays: rangeSchema(),
        conversationId: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      await service.refreshTitles();
      const { rangeDays, conversationId, dailyRates, ...patch } = args ?? {};
      const result = service.saveSettings(
        {
          ...patch,
          ...(dailyRates ? { dailyRates: dailyRates as PluginSettings['dailyRates'] } : {}),
        },
        rangeDays ?? 7,
        conversationId,
      );
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: result,
      };
    },
  );

  server.registerTool(
    'app_rescan_all',
    {
      title: 'App: Rescan All Conversations',
      description: 'App-only tool that scans the local brain folder and refreshes all conversation stats.',
      inputSchema: {
        rangeDays: rangeSchema(),
        conversationId: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      await service.refreshTitles(true);
      const result = service.rescanAll(args?.rangeDays ?? 7, args?.conversationId);
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: result,
      };
    },
  );

  server.registerTool(
    'app_export_json',
    {
      title: 'App: Export JSON',
      description: 'App-only tool returning sanitized JSON export of stats.',
      inputSchema: {},
      _meta: { ui: { visibility: ['app'] } },
    },
    async () => {
      await service.refreshTitles();
      const exported = service.exportJson();
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: { exported },
      };
    },
  );

  return server;
}

async function runStdio(): Promise<void> {
  const dataDir = parseDataDirArg(process.argv.slice(2));
  const server = createMcpServer(dataDir);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

const isDirectCli =
  typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module;

if (isDirectCli) {
  runStdio().catch((err) => {
    process.stderr.write(`agent-effort MCP server error: ${String(err)}\n`);
    process.exit(1);
  });
}
