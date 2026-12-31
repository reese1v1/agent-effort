import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS } from '../src/presets.ts';
import type { ConversationRecord, PluginSettings, StatsStore, TurnRawMetrics } from '../src/types.ts';
import {
  estimateTurn,
  estimateConversation,
  aggregateDashboard,
  formatDuration,
  pickFunComparison,
} from '../src/estimator.ts';

function emptyTurn(overrides: Partial<TurnRawMetrics> = {}): TurnRawMetrics {
  return {
    turnIndex: 0,
    startedAt: '2026-12-31T06:00:00Z',
    endedAt: '2026-12-31T06:01:00Z',
    aiDurationSec: 60,
    promptPreview: 'test',
    model: 'gemini-helium-high',
    inputTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
    modelCallCount: 1,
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
    ...overrides,
  };
}

test('estimateTurn matches exact 5-bucket formula at normal (1.0x)', () => {
  const turn = emptyTurn({
    filesTouched: [
      { bucket: 'code', addedLines: 40, removedLines: 20, editedBlocks: 1 }, // eff=45 -> 45*0.45 = 20.25
      { bucket: 'test', addedLines: 100, removedLines: 0, editedBlocks: 1 }, // 0.9*(36+sqrt(20)*4.5)
    ],
    uniqueFilesRead: 2,
    readEffectiveKB: 7, // 2 + 2.4 = 4.4
    webSearches: 1, // +4.5 = 8.9
    lightCmds: 2, // 1.2
    heavyCmds: 1, // 2.5
    commandsFailed: 2, // 10
    editVerifyLoops: 1, // 2 -> debug = 15.7
    responseChars: 900, // 5
    thinkingChars: 1200, // 1
    modelCallCount: 3, // +1.6 -> writing = 7.6
    subagentCalls: 2, // default dispatch = 3.0
  });

  const est = estimateTurn(turn, DEFAULT_SETTINGS);
  const expectedCoding = 45 * 0.45 + 0.9 * (36 + Math.sqrt(20) * 4.5);
  assert.ok(Math.abs(est.codingMin - expectedCoding) < 0.01);
  assert.ok(Math.abs(est.readingMin - 8.9) < 0.01);
  assert.ok(Math.abs(est.debugMin - 15.7) < 0.01);
  assert.ok(Math.abs(est.writingMin - 7.6) < 0.01);
  assert.ok(Math.abs(est.delegationMin - 3.0) < 0.01);
  assert.ok(Math.abs(est.minMin - est.totalMin * 0.72) < 0.01);
  assert.ok(Math.abs(est.maxMin - est.totalMin * 1.38) < 0.01);
  assert.ok(Math.abs(est.speedupRatio - est.totalMin / 1) < 0.01);

  const withSub: PluginSettings = { ...DEFAULT_SETTINGS, includeSubagentEffort: true };
  assert.equal(estimateTurn(turn, withSub).delegationMin, 12.0);
});

test('Review Focus #5: anti-inflation guards hold on tokens, lockfiles, retry loops, and pure chat', () => {
  const base = emptyTurn({ responseChars: 900, thinkingChars: 1200, modelCallCount: 1 });
  const baseEst = estimateTurn(base, DEFAULT_SETTINGS);
  assert.equal(baseEst.totalMin, 6);

  const hugeTokens = emptyTurn({
    responseChars: 900,
    thinkingChars: 1200,
    modelCallCount: 1,
    inputTokens: 500_000,
    cacheReadTokens: 2_000_000,
  });
  assert.equal(estimateTurn(hugeTokens, DEFAULT_SETTINGS).totalMin, baseEst.totalMin);

  const giantLockfile = emptyTurn({
    filesTouched: [{ bucket: 'low_signal', addedLines: 3000, removedLines: 0, editedBlocks: 1 }],
  });
  assert.ok(estimateTurn(giantLockfile, DEFAULT_SETTINGS).codingMin < 25);

  const fail8 = estimateTurn(emptyTurn({ commandsFailed: 8 }), DEFAULT_SETTINGS);
  const fail50 = estimateTurn(emptyTurn({ commandsFailed: 50 }), DEFAULT_SETTINGS);
  assert.equal(fail50.debugMin, fail8.debugMin);
});

test('preset ordering holds strictly: rookie > normal > senior > god', () => {
  const turn = emptyTurn({
    filesTouched: [{ bucket: 'code', addedLines: 60, removedLines: 10, editedBlocks: 2 }],
    uniqueFilesRead: 3,
    readEffectiveKB: 12,
    heavyCmds: 2,
    commandsFailed: 1,
    responseChars: 1200,
    thinkingChars: 2400,
    modelCallCount: 3,
  });

  const totals = (['rookie', 'normal', 'senior', 'god'] as const).map(
    (activePreset) => estimateTurn(turn, { ...DEFAULT_SETTINGS, activePreset }).totalMin,
  );
  assert.ok(totals[0] > totals[1] && totals[1] > totals[2] && totals[2] > totals[3]);
});

test('aggregateDashboard filters rangeDays, builds daily stacked series, and sorts Top 5', () => {
  const now = new Date('2026-12-31T08:00:00Z');
  const conv = (id: string, iso: string, addedLines: number): ConversationRecord => ({
    id,
    title: `Conv ${id}`,
    transcriptPath: `/fake/${id}.jsonl`,
    fileSize: 100,
    mtimeMs: 100,
    parsedByteOffset: 100,
    updatedAt: iso,
    turns: [
      emptyTurn({
        startedAt: iso,
        endedAt: iso,
        aiDurationSec: 30,
        filesTouched: [{ bucket: 'code', addedLines, removedLines: 0, editedBlocks: 1 }],
      }),
    ],
  });

  const store: StatsStore = {
    version: 1,
    conversations: {
      a: conv('a', '2026-12-31T06:00:00Z', 80),
      b: conv('b', '2026-12-29T06:00:00Z', 40),
      c: conv('c', '2026-11-01T06:00:00Z', 200), // outside 7d
    },
  };

  const d7 = aggregateDashboard(store, DEFAULT_SETTINGS, 7, now);
  assert.equal(d7.conversationCount, 2);
  assert.equal(d7.topConversations[0].id, 'a');
  assert.equal(d7.dailySeries.length, 2);

  const dAll = aggregateDashboard(store, DEFAULT_SETTINGS, 0, now);
  assert.equal(dAll.conversationCount, 3);
  assert.equal(dAll.topConversations[0].id, 'c');

  const convEst = estimateConversation(store.conversations.a, DEFAULT_SETTINGS);
  assert.equal(convEst.turnCount, 1);
  assert.ok(convEst.total.totalMin > 0);
});

test('formatDuration and pickFunComparison format readable Chinese copy', () => {
  assert.equal(formatDuration(24), '约 24 分钟');
  assert.equal(formatDuration(144), '约 2.4 小时');
  assert.equal(formatDuration(576), '约 1.2 人日');
  assert.ok(pickFunComparison(30).length > 0);
  assert.ok(pickFunComparison(240).length > 0);
  assert.ok(pickFunComparison(600).length > 0);
  // Default coffee ratio: 2 cups per 1 workday (480 min)
  assert.equal(pickFunComparison(480), '相当于替你肝了 1.0 个工作日，少喝约 2 杯续命咖啡');
  assert.equal(pickFunComparison(1440), '相当于替你肝了 3.0 个工作日，少喝约 6 杯续命咖啡');
});

test('formatDuration handles rounding boundaries and non-finite inputs', () => {
  assert.equal(formatDuration(59.6), '约 1.0 小时');
  assert.equal(formatDuration(479.9), '约 1.0 人日');
  assert.equal(formatDuration(479.4), '约 1.0 人日');
  assert.equal(formatDuration(Number.NaN), '—');
  assert.equal(formatDuration(Number.POSITIVE_INFINITY), '—');
  assert.equal(formatDuration(Number.NEGATIVE_INFINITY), '—');
});

test('aggregateDashboard buckets dailySeries by local YYYY-MM-DD and guards invalid timestamps', () => {
  const localLate = new Date(2026, 11, 31, 0, 30, 0); // 00:30 local time
  const localYear = localLate.getFullYear();
  const localMonth = String(localLate.getMonth() + 1).padStart(2, '0');
  const localDay = String(localLate.getDate()).padStart(2, '0');
  const expectedLocalDate = `${localYear}-${localMonth}-${localDay}`;
  const now = new Date(localLate.getTime() + 60 * 60 * 1000);

  const conv = (id: string, startedAt: string): ConversationRecord => ({
    id,
    title: `Conv ${id}`,
    transcriptPath: `/fake/${id}.jsonl`,
    fileSize: 100,
    mtimeMs: 100,
    parsedByteOffset: 100,
    updatedAt: startedAt,
    turns: [
      emptyTurn({
        startedAt,
        endedAt: startedAt,
        aiDurationSec: 30,
        filesTouched: [{ bucket: 'code', addedLines: 20, removedLines: 0, editedBlocks: 1 }],
      }),
    ],
  });

  const store: StatsStore = {
    version: 1,
    conversations: {
      valid: conv('valid', localLate.toISOString()),
      invalid: conv('invalid', 'invalid-date'),
    },
  };

  const d1 = aggregateDashboard(store, DEFAULT_SETTINGS, 1, now);
  assert.equal(d1.conversationCount, 1);
  assert.equal(d1.dailySeries.length, 1);
  assert.equal(d1.dailySeries[0].date, expectedLocalDate);

  const dAll = aggregateDashboard(store, DEFAULT_SETTINGS, 0, now);
  assert.equal(dAll.conversationCount, 2);
  assert.equal(dAll.dailySeries.length, 1);
  assert.equal(dAll.dailySeries[0].date, expectedLocalDate);
});
