export type FileBucket = 'code' | 'test' | 'config_doc' | 'low_signal';

export type PresetId = 'rookie' | 'normal' | 'senior' | 'god' | 'custom';

export interface DimensionMultipliers {
  coding: number;
  reading: number;
  debug: number;
  writing: number;
}

export interface PresetDefinition {
  id: PresetId;
  emoji: string;
  label: string;
  tagline: string;
  multipliers: DimensionMultipliers;
}

export interface FileTouchMetrics {
  bucket: FileBucket;
  addedLines: number;
  removedLines: number;
  editedBlocks: number;
}

export interface TurnRawMetrics {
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
  filesTouched: FileTouchMetrics[];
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
}

export interface ConversationRecord {
  id: string;
  title: string;
  transcriptPath: string;
  fileSize: number;
  mtimeMs: number;
  parsedByteOffset: number;
  updatedAt: string;
  turns: TurnRawMetrics[];
}

export interface PluginSettings {
  activePreset: PresetId;
  customMultipliers: DimensionMultipliers;
  dailyRates: Record<PresetId, number>;
  showSalaryEstimate: boolean;
  showFunComparisons: boolean;
  includePromptPreview: boolean;
  includeSubagentEffort: boolean;
}

export interface StatsStore {
  version: 1;
  conversations: Record<string, ConversationRecord>;
}

export interface EffortBreakdown {
  codingMin: number;
  readingMin: number;
  debugMin: number;
  writingMin: number;
  delegationMin: number;
  totalMin: number;
  minMin: number;
  maxMin: number;
  speedupRatio: number;
}

export interface DailySeriesPoint {
  date: string;
  codingMin: number;
  readingMin: number;
  debugMin: number;
  writingMin: number;
  delegationMin: number;
  totalMin: number;
}

export interface ConversationSummaryItem {
  id: string;
  title: string;
  updatedAt: string;
  turnCount: number;
  aiDurationSec: number;
  totalMin: number;
  minMin: number;
  maxMin: number;
  speedupRatio: number;
}

export interface DashboardPayload {
  rangeDays: 1 | 7 | 30 | 0;
  conversationCount: number;
  turnCount: number;
  totalAiDurationSec: number;
  totals: EffortBreakdown;
  dailySeries: DailySeriesPoint[];
  topConversations: ConversationSummaryItem[];
  conversations: ConversationSummaryItem[];
  funComparison: string;
  settings: PluginSettings;
  presets: readonly PresetDefinition[];
}

export interface ConversationDetailPayload {
  id: string;
  title: string;
  updatedAt: string;
  turnCount: number;
  aiDurationSec: number;
  total: EffortBreakdown;
  funComparison: string;
  turns: Array<{
    metrics: TurnRawMetrics;
    effort: EffortBreakdown;
  }>;
  settings: PluginSettings;
  presets: readonly PresetDefinition[];
  availableConversations: Array<{
    id: string;
    title: string;
    updatedAt: string;
    turnCount: number;
    totalMin: number;
  }>;
}
