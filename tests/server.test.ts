import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEffortService, loadAppHtml } from '../src/server.ts';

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

test('createEffortService auto-backfills, switches presets instantaneously, defaults to latest conv, and sanitizes exports', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ae-srv-data-'));
  const brainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ae-srv-brain-'));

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
