import { PRESETS, resolveMultipliers } from './presets.ts';
import type {
  ConversationRecord,
  ConversationSummaryItem,
  DailySeriesPoint,
  DashboardPayload,
  EffortBreakdown,
  FileBucket,
  PluginSettings,
  StatsStore,
  TurnRawMetrics,
} from './types.ts';

const FILE_WEIGHTS: Record<FileBucket, number> = {
  code: 1.0,
  test: 0.9,
  config_doc: 0.45,
  low_signal: 0.08,
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function fileLinesToMinutes(effectiveLines: number): number {
  if (effectiveLines <= 0) return 0;
  if (effectiveLines <= 80) {
    return effectiveLines * 0.45;
  }
  return 36 + Math.sqrt(effectiveLines - 80) * 4.5;
}

export function estimateTurn(metrics: TurnRawMetrics, settings: PluginSettings): EffortBreakdown {
  const m = resolveMultipliers(settings);

  let rawCoding = 0;
  for (const f of metrics.filesTouched) {
    const effLines = f.addedLines + f.removedLines * 0.25;
    rawCoding += FILE_WEIGHTS[f.bucket] * fileLinesToMinutes(effLines);
  }

  const rawReading =
    Math.min(metrics.readEffectiveKB / 3.5, 45) +
    metrics.uniqueFilesRead * 1.2 +
    metrics.webSearches * 4.5;

  const rawDebug =
    metrics.lightCmds * 0.6 +
    metrics.heavyCmds * 2.5 +
    Math.min(metrics.commandsFailed, 8) * 5.0 +
    metrics.editVerifyLoops * 2.0;

  const rawWriting =
    Math.min(metrics.responseChars / 180, 20) +
    Math.min(metrics.thinkingChars / 1200, 12) +
    Math.max(0, metrics.modelCallCount - 1) * 0.8;

  const delegationMin = settings.includeSubagentEffort
    ? metrics.subagentCalls * 6.0
    : metrics.subagentCalls * 1.5;

  const codingMin = rawCoding * m.coding;
  const readingMin = rawReading * m.reading;
  const debugMin = rawDebug * m.debug;
  const writingMin = rawWriting * m.writing;
  const totalMin = codingMin + readingMin + debugMin + writingMin + delegationMin;
  const aiMinutes = Math.max(metrics.aiDurationSec / 60, 0.2);

  return {
    codingMin: round2(codingMin),
    readingMin: round2(readingMin),
    debugMin: round2(debugMin),
    writingMin: round2(writingMin),
    delegationMin: round2(delegationMin),
    totalMin: round2(totalMin),
    minMin: round2(totalMin * 0.72),
    maxMin: round2(totalMin * 1.38),
    speedupRatio: round2(totalMin / aiMinutes),
  };
}

function sumBreakdowns(list: EffortBreakdown[], totalAiDurationSec: number): EffortBreakdown {
  let codingMin = 0;
  let readingMin = 0;
  let debugMin = 0;
  let writingMin = 0;
  let delegationMin = 0;
  for (const item of list) {
    codingMin += item.codingMin;
    readingMin += item.readingMin;
    debugMin += item.debugMin;
    writingMin += item.writingMin;
    delegationMin += item.delegationMin;
  }
  const totalMin = codingMin + readingMin + debugMin + writingMin + delegationMin;
  const aiMinutes = Math.max(totalAiDurationSec / 60, 0.2);
  return {
    codingMin: round2(codingMin),
    readingMin: round2(readingMin),
    debugMin: round2(debugMin),
    writingMin: round2(writingMin),
    delegationMin: round2(delegationMin),
    totalMin: round2(totalMin),
    minMin: round2(totalMin * 0.72),
    maxMin: round2(totalMin * 1.38),
    speedupRatio: totalMin > 0 ? round2(totalMin / aiMinutes) : 0,
  };
}

export function estimateConversation(
  conv: ConversationRecord,
  settings: PluginSettings,
): { total: EffortBreakdown; turns: EffortBreakdown[]; aiDurationSec: number; turnCount: number } {
  const turns = conv.turns.map((t) => estimateTurn(t, settings));
  const aiDurationSec = conv.turns.reduce((acc, t) => acc + t.aiDurationSec, 0);
  return {
    total: sumBreakdowns(turns, aiDurationSec),
    turns,
    aiDurationSec,
    turnCount: conv.turns.length,
  };
}

function formatLocalDateKey(ts: number): string {
  const d = new Date(ts);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatDuration(minutes: number): string {
  if (!Number.isFinite(minutes)) {
    return '—';
  }
  if (minutes < 1) {
    return '不到 1 分钟';
  }
  const roundedMinutes = Math.round(minutes);
  if (roundedMinutes < 60) {
    return `约 ${roundedMinutes} 分钟`;
  }
  const hours = Math.round((minutes / 60) * 10) / 10;
  if (roundedMinutes < 480 && hours < 8) {
    return `约 ${hours.toFixed(1)} 小时`;
  }
  return `约 ${(minutes / 480).toFixed(1)} 人日`;
}

export function pickFunComparison(totalMinutes: number): string {
  if (totalMinutes < 10) {
    return '相当于泡了一杯速溶咖啡的工夫';
  }
  if (totalMinutes < 45) {
    return '相当于刷了一集轻松短剧，活却已经干完';
  }
  if (totalMinutes < 120) {
    return '相当于喝完一杯冰美式 + 听完半张专辑';
  }
  if (totalMinutes < 240) {
    return '相当于看了一部院线大片，顺带省下小半个下午';
  }
  if (totalMinutes < 480) {
    return '相当于直接为你扛掉了大半个工作日';
  }
  const days = (totalMinutes / 480).toFixed(1);
  const coffees = Math.max(2, Math.round((totalMinutes / 480) * 2));
  return `相当于替你肝了 ${days} 个工作日，少喝约 ${coffees} 杯续命咖啡`;
}

export function aggregateDashboard(
  store: StatsStore,
  settings: PluginSettings,
  rangeDays: 1 | 7 | 30 | 0,
  now: Date = new Date(),
): DashboardPayload {
  const cutoffMs =
    rangeDays > 0 ? now.getTime() - rangeDays * 24 * 60 * 60 * 1000 : Number.NEGATIVE_INFINITY;

  const dailyMap = new Map<string, DailySeriesPoint>();
  const convSummaries: ConversationSummaryItem[] = [];
  const allBreakdowns: EffortBreakdown[] = [];
  let totalTurns = 0;
  let totalAiDurationSec = 0;

  for (const conv of Object.values(store.conversations)) {
    const filteredTurns = conv.turns.filter((t) => {
      const ts = Date.parse(t.startedAt || conv.updatedAt);
      if (rangeDays > 0) {
        return Number.isFinite(ts) && ts >= cutoffMs;
      }
      return true;
    });
    if (filteredTurns.length === 0) {
      continue;
    }

    const convBreakdowns: EffortBreakdown[] = [];
    let convAiSec = 0;
    for (const turn of filteredTurns) {
      const est = estimateTurn(turn, settings);
      convBreakdowns.push(est);
      allBreakdowns.push(est);
      convAiSec += turn.aiDurationSec;
      totalAiDurationSec += turn.aiDurationSec;
      totalTurns += 1;

      const ts = Date.parse(turn.startedAt || conv.updatedAt);
      if (!Number.isFinite(ts)) {
        continue;
      }
      const dateKey = formatLocalDateKey(ts);
      let point = dailyMap.get(dateKey);
      if (!point) {
        point = {
          date: dateKey,
          codingMin: 0,
          readingMin: 0,
          debugMin: 0,
          writingMin: 0,
          delegationMin: 0,
          totalMin: 0,
        };
        dailyMap.set(dateKey, point);
      }
      point.codingMin = round2(point.codingMin + est.codingMin);
      point.readingMin = round2(point.readingMin + est.readingMin);
      point.debugMin = round2(point.debugMin + est.debugMin);
      point.writingMin = round2(point.writingMin + est.writingMin);
      point.delegationMin = round2(point.delegationMin + est.delegationMin);
      point.totalMin = round2(point.totalMin + est.totalMin);
    }

    const convTotal = sumBreakdowns(convBreakdowns, convAiSec);
    convSummaries.push({
      id: conv.id,
      title: conv.title,
      updatedAt: conv.updatedAt,
      turnCount: filteredTurns.length,
      aiDurationSec: convAiSec,
      totalMin: convTotal.totalMin,
      minMin: convTotal.minMin,
      maxMin: convTotal.maxMin,
      speedupRatio: convTotal.speedupRatio,
    });
  }

  const totals = sumBreakdowns(allBreakdowns, totalAiDurationSec);
  const dailySeries = [...dailyMap.values()].sort((a, b) => a.date.localeCompare(b.date));
  const topConversations = [...convSummaries]
    .sort((a, b) => b.totalMin - a.totalMin)
    .slice(0, 5);
  const conversations = [...convSummaries].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  return {
    rangeDays,
    conversationCount: convSummaries.length,
    turnCount: totalTurns,
    totalAiDurationSec,
    totals,
    dailySeries,
    topConversations,
    conversations,
    funComparison: settings.showFunComparisons ? pickFunComparison(totals.totalMin) : '',
    settings,
    presets: PRESETS,
  };
}
