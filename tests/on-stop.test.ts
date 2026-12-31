import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadStore } from '../src/store.ts';

test('on-stop hook updates store incrementally, outputs strictly {}, is idempotent, and fails open', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ae-hook-data-'));
  const logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ae-hook-log-'));
  const transcriptPath = path.join(logDir, 'transcript.jsonl');

  fs.writeFileSync(
    transcriptPath,
    JSON.stringify({
      step_index: 0,
      source: 'USER_EXPLICIT',
      type: 'USER_INPUT',
      created_at: '2026-12-31T06:00:00Z',
      content: '<USER_REQUEST>测试 Hook 写入</USER_REQUEST>',
    }) +
      '\n' +
      JSON.stringify({
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-31T06:00:04Z',
        content: '完成',
      }) +
      '\n',
    'utf8',
  );

  const runHook = (stdinPayload: string) =>
    spawnSync(process.execPath, ['--import', 'tsx', 'src/on-stop.ts'], {
      cwd: path.resolve('.'),
      env: { ...process.env, PLUGIN_DATA: dataDir },
      input: stdinPayload,
      encoding: 'utf8',
    });

  const payload = JSON.stringify({ conversationId: 'conv-hook-1', transcriptPath });
  const r1 = runHook(payload);
  assert.equal(r1.status, 0);
  assert.equal(r1.stdout.trim(), '{}');

  const s1 = loadStore(dataDir);
  assert.equal(s1.conversations['conv-hook-1']?.turns.length, 1);

  // Idempotent re-run
  const r2 = runHook(payload);
  assert.equal(r2.status, 0);
  assert.equal(r2.stdout.trim(), '{}');
  const s2 = loadStore(dataDir);
  assert.equal(s2.conversations['conv-hook-1']?.turns.length, 1);

  // Malformed stdin fails open
  const bad = runHook('{not valid json');
  assert.equal(bad.status, 0);
  assert.equal(bad.stdout.trim(), '{}');
});
