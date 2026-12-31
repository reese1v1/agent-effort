import type { DimensionMultipliers, PluginSettings, PresetDefinition, PresetId } from './types.ts';

export const PRESETS: readonly PresetDefinition[] = [
  {
    id: 'rookie',
    emoji: '🐣',
    label: '新手菜鸟',
    tagline: '边查文档边踩坑，修个小错也要折腾半天',
    multipliers: { coding: 2.2, reading: 2.5, debug: 3.2, writing: 1.8 },
  },
  {
    id: 'normal',
    emoji: '🧑‍💻',
    label: '普通工程师',
    tagline: '基准线，按常规熟练开发者节奏估算',
    multipliers: { coding: 1.0, reading: 1.0, debug: 1.0, writing: 1.0 },
  },
  {
    id: 'senior',
    emoji: '🧠',
    label: '高级工程师',
    tagline: '一眼抓重点、阅读快、很少反复试错',
    multipliers: { coding: 0.62, reading: 0.55, debug: 0.48, writing: 0.68 },
  },
  {
    id: 'god',
    emoji: '⚡',
    label: '大神',
    tagline: '键盘冒烟、直觉定位根因、降维打击',
    multipliers: { coding: 0.34, reading: 0.28, debug: 0.24, writing: 0.42 },
  },
  {
    id: 'custom',
    emoji: '🎛️',
    label: '自定义',
    tagline: '滑块自由微调各维度系数',
    multipliers: { coding: 1.0, reading: 1.0, debug: 1.0, writing: 1.0 },
  },
] as const;

export const DEFAULT_DAILY_RATES: Record<PresetId, number> = {
  rookie: 400,
  normal: 1000,
  senior: 1800,
  god: 3200,
  custom: 1200,
};

export const DEFAULT_SETTINGS: PluginSettings = {
  activePreset: 'normal',
  customMultipliers: { coding: 1.0, reading: 1.0, debug: 1.0, writing: 1.0 },
  dailyRates: { ...DEFAULT_DAILY_RATES },
  showSalaryEstimate: true,
  showFunComparisons: true,
  includePromptPreview: true,
  includeSubagentEffort: false,
};

const VALID_PRESET_IDS = new Set<PresetId>(PRESETS.map((p) => p.id));

export function clampMultiplier(value: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 1.0;
  }
  const clamped = Math.min(5.0, Math.max(0.1, value));
  return Math.round(clamped * 100) / 100;
}

export function normalizeMultipliers(
  input?: Partial<DimensionMultipliers>,
  fallback: DimensionMultipliers = DEFAULT_SETTINGS.customMultipliers,
): DimensionMultipliers {
  return {
    coding: clampMultiplier(input?.coding ?? fallback.coding),
    reading: clampMultiplier(input?.reading ?? fallback.reading),
    debug: clampMultiplier(input?.debug ?? fallback.debug),
    writing: clampMultiplier(input?.writing ?? fallback.writing),
  };
}

export function clampDailyRate(value: number, fallback = DEFAULT_DAILY_RATES.normal): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.round(Math.min(100000, Math.max(0, value)));
}

export function normalizeDailyRates(
  input?: Partial<Record<PresetId, number>>,
): Record<PresetId, number> {
  return {
    rookie: clampDailyRate(input?.rookie ?? DEFAULT_DAILY_RATES.rookie, DEFAULT_DAILY_RATES.rookie),
    normal: clampDailyRate(input?.normal ?? DEFAULT_DAILY_RATES.normal, DEFAULT_DAILY_RATES.normal),
    senior: clampDailyRate(input?.senior ?? DEFAULT_DAILY_RATES.senior, DEFAULT_DAILY_RATES.senior),
    god: clampDailyRate(input?.god ?? DEFAULT_DAILY_RATES.god, DEFAULT_DAILY_RATES.god),
    custom: clampDailyRate(input?.custom ?? DEFAULT_DAILY_RATES.custom, DEFAULT_DAILY_RATES.custom),
  };
}

export function normalizeSettings(input?: Partial<PluginSettings>): PluginSettings {
  const activePreset =
    input?.activePreset && VALID_PRESET_IDS.has(input.activePreset)
      ? input.activePreset
      : DEFAULT_SETTINGS.activePreset;

  return {
    activePreset,
    customMultipliers: normalizeMultipliers(input?.customMultipliers),
    dailyRates: normalizeDailyRates(input?.dailyRates),
    showSalaryEstimate:
      typeof input?.showSalaryEstimate === 'boolean'
        ? input.showSalaryEstimate
        : DEFAULT_SETTINGS.showSalaryEstimate,
    showFunComparisons:
      typeof input?.showFunComparisons === 'boolean'
        ? input.showFunComparisons
        : DEFAULT_SETTINGS.showFunComparisons,
    includePromptPreview:
      typeof input?.includePromptPreview === 'boolean'
        ? input.includePromptPreview
        : DEFAULT_SETTINGS.includePromptPreview,
    includeSubagentEffort:
      typeof input?.includeSubagentEffort === 'boolean'
        ? input.includeSubagentEffort
        : DEFAULT_SETTINGS.includeSubagentEffort,
  };
}

export function resolveMultipliers(settings: PluginSettings): DimensionMultipliers {
  if (settings.activePreset === 'custom') {
    return normalizeMultipliers(settings.customMultipliers);
  }
  const preset = PRESETS.find((p) => p.id === settings.activePreset) ?? PRESETS[1];
  return { ...preset.multipliers };
}
