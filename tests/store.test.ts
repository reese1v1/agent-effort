import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  loadSettings,
  saveSettings,
  loadStore,
  atomicWriteFileSync,
  scanAllBrains,
  updateConversationFromTranscript,
} from '../src/store.ts';
import { DEFAULT_SETTINGS } from '../src/presets.ts';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ae-store-'));
}

test('missing store and settings return safe defaults and round-trip cleanly', () => {
  const dataDir = makeTempDir();
  assert.deepEqual(loadStore(dataDir), { version: 1, conversations: {} });
  assert.deepEqual(loadSettings(dataDir), DEFAULT_SETTINGS);

  const saved = saveSettings(dataDir, {
    ...DEFAULT_SETTINGS,
    activePreset: 'god',
    showFunComparisons: false,
  });
  assert.equal(saved.activePreset, 'god');
  assert.deepEqual(loadSettings(dataDir), saved);
});

test('Review Focus #4: atomicWriteFileSync retries transient EPERM/EBUSY and cleans temp files', () => {
  const dir = makeTempDir();
  const target = path.join(dir, 'stats.json');
  let attempts = 0;

  atomicWriteFileSync(target, '{"ok":true}', {
    renameFn: (src, dst) => {
      attempts++;
      if (attempts < 3) {
        const err = new Error('busy') as NodeJS.ErrnoException;
        err.code = attempts === 1 ? 'EPERM' : 'EBUSY';
        throw err;
      }
      fs.renameSync(src, dst);
    },
  });

  assert.equal(attempts, 3);
  assert.equal(fs.readFileSync(target, 'utf8'), '{"ok":true}');
  assert.deepEqual(fs.readdirSync(dir), ['stats.json']);
});

test('scanAllBrains discovers nested transcripts and is idempotent on re-scan', () => {
  const dataDir = makeTempDir();
  const brainDir = makeTempDir();

  const convDir = path.join(brainDir, 'conv-alpha', '.system_generated', 'logs');
  fs.mkdirSync(convDir, { recursive: true });
  fs.writeFileSync(
    path.join(convDir, 'transcript.jsonl'),
    JSON.stringify({
      step_index: 0,
      source: 'USER_EXPLICIT',
      type: 'USER_INPUT',
      created_at: '2026-12-31T06:00:00Z',
      content: '<USER_REQUEST>hello world</USER_REQUEST>',
    }) + '\n',
    'utf8',
  );
  fs.mkdirSync(path.join(brainDir, 'empty-dir'), { recursive: true });

  const first = scanAllBrains(dataDir, brainDir);
  assert.equal(first.scanned, 1);
  assert.equal(first.updated, 1);
  assert.equal(first.totalConversations, 1);

  const second = scanAllBrains(dataDir, brainDir);
  assert.equal(second.scanned, 1);
  assert.equal(second.updated, 0);
  assert.equal(second.totalConversations, 1);

  const rec = updateConversationFromTranscript(
    dataDir,
    path.join(convDir, 'transcript.jsonl'),
    'conv-alpha',
  );
  assert.ok(rec);
  assert.equal(rec.turns.length, 1);
});
