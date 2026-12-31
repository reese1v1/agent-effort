import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createEffortService,
  customMultipliersSchema,
  loadAppHtml,
  parseDataDirArg,
  trimConversationForModel,
} from '../src/server.ts';
import { defaultDataDir } from '../src/store.ts';

function makeBrainWithConv(brainDir: string, id: string, iso: string, prompt: string, added: number): void {
  const logDir = path.join(brainDir, id, '.system_generated', 'logs');
  fs.mkdirSync(logDir, { recursive: true });
  const lines = [
    {
      step_index: 0,
      source: 'USER_EXPLICIT',
      type: 'USER_INPUT',
      created_at: iso,
      content: `<USER_REQUEST>${prompt}</USER_REQUEST>`,
    },
    {
      step_index: 1,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      created_at: iso,
      model: 'gemini-helium-high',
      thinking: 'PRIVATE_THINKING_SHOULD_NOT_EXPORT',
      tool_calls: [
        {
          name: 'write_file',
          args: {
            Path: JSON.stringify('src/demo.ts'),
            Content: JSON.stringify(Array.from({ length: added }, (_, i) => `export const x${i} = ${i};`).join('\n')),
          },
        },
      ],
    },
    {
      step_index: 2,
      source: 'MODEL',
      type: 'GENERIC',
      created_at: iso,
      content: 'ok',
    },
  ];
  fs.writeFileSync(
    path.join(logDir, 'transcript.jsonl'),
    lines.map((l) => JSON.stringify(l)).join('\n') + '\n',
    'utf8',
  );
}

test('createEffortService auto-backfills, switches presets instantaneously, defaults to latest conv, and sanitizes exports', (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ae-srv-data-'));
  const brainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ae-srv-brain-'));
  t.after(() => {
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(brainDir, { recursive: true, force: true });
  });

  makeBrainWithConv(brainDir, 'conv-old', '2026-12-28T06:00:00Z', '旧任务', 20);
  makeBrainWithConv(brainDir, 'conv-new', '2026-12-31T06:00:00Z', '最新任务', 40);

  const svc = createEffortService(dataDir, { brainDir });
  const dashNormal = svc.getDashboard(0);
  assert.equal(dashNormal.conversationCount, 2);

  // Default conversation is most recently updated
  const latest = svc.getConversation();
  assert.ok(latest);
  assert.equal(latest.id, 'conv-new');

  // Switching preset recalculates immediately without re-parsing
  const afterRookie = svc.saveSettings({ activePreset: 'rookie' });
  assert.ok(afterRookie.dashboard.totals.totalMin > dashNormal.totals.totalMin);

  // Export JSON contains no raw thinking or source code bodies
  const exported = svc.exportJson();
  const text = JSON.stringify(exported);
  assert.ok(!text.includes('PRIVATE_THINKING_SHOULD_NOT_EXPORT'));
  assert.ok(!text.includes('export const x0 = 0;'));

  // Toggling includePromptPreview off forces re-parse and strips stored previews immediately
  const stripped = svc.saveSettings({ includePromptPreview: false });
  assert.equal(stripped.conversation?.turns[0].metrics.promptPreview, '');
});

test('saveSettings and rescanAll preserve requested non-latest conversationId', (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ae-srv-keep-data-'));
  const brainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ae-srv-keep-brain-'));
  t.after(() => {
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(brainDir, { recursive: true, force: true });
  });

  makeBrainWithConv(brainDir, 'conv-old', '2026-12-28T06:00:00Z', '旧任务', 20);
  makeBrainWithConv(brainDir, 'conv-new', '2026-12-31T06:00:00Z', '最新任务', 40);

  const svc = createEffortService(dataDir, { brainDir });
  svc.getDashboard(0);

  const afterSave = svc.saveSettings({ activePreset: 'senior' }, 7, 'conv-old');
  assert.equal(afterSave.conversation?.id, 'conv-old');

  const afterRescan = svc.rescanAll(7, 'conv-old');
  assert.equal(afterRescan.conversation?.id, 'conv-old');
});

test('getConversation rescans once when requested conversationId is missing from cache, and returns null if still absent', (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ae-srv-miss-data-'));
  const brainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ae-srv-miss-brain-'));
  t.after(() => {
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(brainDir, { recursive: true, force: true });
  });

  makeBrainWithConv(brainDir, 'conv-1', '2026-12-28T06:00:00Z', '初始任务', 10);

  const svc = createEffortService(dataDir, { brainDir });
  assert.equal(svc.getConversation()?.id, 'conv-1');

  // Add a brand-new conversation after initial backfill
  makeBrainWithConv(brainDir, 'conv-2', '2026-12-31T07:00:00Z', '新增任务', 15);
  const found = svc.getConversation('conv-2');
  assert.ok(found);
  assert.equal(found.id, 'conv-2');

  // Truly missing ID returns null instead of silently returning conv-2
  const missing = svc.getConversation('does-not-exist');
  assert.equal(missing, null);
});

test('customMultipliersSchema enforces finite [0.1, 5] bounds and parseDataDirArg falls back on empty value', () => {
  assert.ok(
    customMultipliersSchema.safeParse({ coding: 0.1, reading: 1, debug: 2.5, writing: 5 }).success,
  );
  for (const bad of [-1, 0, 0.05, 5.01, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(
      customMultipliersSchema.safeParse({ coding: bad, reading: 1, debug: 1, writing: 1 }).success,
      false,
      `expected ${bad} to be rejected`,
    );
  }

  assert.equal(parseDataDirArg(['--data_dir=']), defaultDataDir());
  assert.equal(parseDataDirArg(['--data_dir=   ']), defaultDataDir());
  assert.equal(parseDataDirArg(['--data_dir=C:/custom/dir']), 'C:/custom/dir');
  assert.equal(parseDataDirArg([]), defaultDataDir());
});

test('trimConversationForModel caps turns at 50 and availableConversations at 100', (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ae-srv-trim-data-'));
  const brainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ae-srv-trim-brain-'));
  t.after(() => {
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(brainDir, { recursive: true, force: true });
  });

  makeBrainWithConv(brainDir, 'conv-base', '2026-12-31T06:00:00Z', '基础', 5);
  const svc = createEffortService(dataDir, { brainDir });
  const conv = svc.getConversation('conv-base');
  assert.ok(conv);

  const bigConv = {
    ...conv,
    turnCount: 75,
    turns: Array.from({ length: 75 }, (_, i) => ({
      metrics: { ...conv.turns[0].metrics, turnIndex: 74 - i },
      effort: conv.turns[0].effort,
    })),
    availableConversations: [
      ...Array.from({ length: 80 }, (_, i) => ({
        id: `z-${i}`,
        title: `Zero ${i}`,
        updatedAt: '2026-12-31T10:00:00Z',
        turnCount: 0,
        totalMin: 0,
      })),
      ...Array.from({ length: 40 }, (_, i) => ({
        id: `r-${i}`,
        title: `Real ${i}`,
        updatedAt: '2026-12-30T06:00:00Z',
        turnCount: 2,
        totalMin: 20,
      })),
    ],
  };

  const trimmed = trimConversationForModel(bigConv);
  assert.ok(trimmed);
  assert.equal(trimmed.turns.length, 50);
  assert.equal(trimmed.turns[0].metrics.turnIndex, 74);
  assert.equal(trimmed.availableConversations.length, 100);
  assert.equal(trimmed.availableConversations.filter((c) => c.turnCount > 0).length, 40);
  assert.equal(trimConversationForModel(null), null);
});

test('getConversation without id prefers latest non-zero-turn conversation and populates totalMin', (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ae-srv-nz-data-'));
  const brainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ae-srv-nz-brain-'));
  t.after(() => {
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(brainDir, { recursive: true, force: true });
  });

  makeBrainWithConv(brainDir, 'conv-real', '2026-12-30T06:00:00Z', '真实对话', 20);
  const zeroDir = path.join(brainDir, 'conv-zero', '.system_generated', 'logs');
  fs.mkdirSync(zeroDir, { recursive: true });
  fs.writeFileSync(
    path.join(zeroDir, 'transcript.jsonl'),
    JSON.stringify({
      step_index: 0,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      created_at: '2026-12-31T12:00:00Z',
      content: 'internal worker',
    }) + '\n',
    'utf8',
  );

  const svc = createEffortService(dataDir, { brainDir });
  const latest = svc.getConversation();
  assert.ok(latest);
  assert.equal(latest.id, 'conv-real');
  const realItem = latest.availableConversations.find((c) => c.id === 'conv-real');
  assert.ok(realItem && realItem.totalMin > 0);
});

test('loadAppHtml honors AGENT_EFFORT_APP_HTML override', () => {
  const tmpHtml = path.join(os.tmpdir(), `ae-custom-${Date.now()}.html`);
  fs.writeFileSync(tmpHtml, '<!doctype html><html><body>CUSTOM</body></html>', 'utf8');
  const prev = process.env.AGENT_EFFORT_APP_HTML;
  try {
    process.env.AGENT_EFFORT_APP_HTML = tmpHtml;
    assert.ok(loadAppHtml().includes('CUSTOM'));
  } finally {
    if (prev === undefined) delete process.env.AGENT_EFFORT_APP_HTML;
    else process.env.AGENT_EFFORT_APP_HTML = prev;
    fs.unlinkSync(tmpHtml);
  }
});
