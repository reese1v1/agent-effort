import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  safeParseArg,
  safeParseTextArg,
  classifyFileBucket,
  stripAntigravityTags,
  parseTranscriptIncremental,
  deriveConversationTitle,
} from '../src/parser.ts';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ae-parser-'));
}

test('safeParseArg unwraps JSON-encoded strings and preserves plain values', () => {
  assert.equal(safeParseArg('"C:\\\\Users\\\\a\\\\b.ts"'), 'C:\\Users\\a\\b.ts');
  assert.equal(safeParseArg('"line1\\nline2"'), 'line1\nline2');
  assert.deepEqual(safeParseArg('[{"Target":"a","Replacement":"b"}]'), [{ Target: 'a', Replacement: 'b' }]);
  assert.equal(safeParseArg('plain text'), 'plain text');
  assert.equal(safeParseArg('"broken json'), '"broken json');
  assert.equal(safeParseArg(42), 42);
  assert.deepEqual(safeParseArg({ a: 1 }), { a: 1 });
});

test('classifyFileBucket classifies code, test, config_doc, and low_signal paths', () => {
  assert.equal(classifyFileBucket('src/app.ts'), 'code');
  assert.equal(classifyFileBucket('backend/main.py'), 'code');
  assert.equal(classifyFileBucket('cmd/server.go'), 'code');
  assert.equal(classifyFileBucket('lib/core.rs'), 'code');

  assert.equal(classifyFileBucket('src/parser.test.ts'), 'test');
  assert.equal(classifyFileBucket('src/parser.spec.js'), 'test');
  assert.equal(classifyFileBucket('tests/test_core.py'), 'test');

  assert.equal(classifyFileBucket('README.md'), 'config_doc');
  assert.equal(classifyFileBucket('package.json'), 'config_doc');
  assert.equal(classifyFileBucket('ui/index.html'), 'config_doc');
  assert.equal(classifyFileBucket('ui/styles.css'), 'config_doc');

  assert.equal(classifyFileBucket('package-lock.json'), 'low_signal');
  assert.equal(classifyFileBucket('pnpm-lock.yaml'), 'low_signal');
  assert.equal(classifyFileBucket('dist/bundle.min.js'), 'low_signal');
  assert.equal(classifyFileBucket('vendor/lib.min.css'), 'low_signal');
});

test('stripAntigravityTags extracts USER_REQUEST body and strips metadata blocks', () => {
  const raw = [
    '<USER_REQUEST>',
    '帮我重构一下解析器逻辑，',
    '支持增量读取。',
    '</USER_REQUEST>',
    '<ADDITIONAL_METADATA>The current time is 2026.</ADDITIONAL_METADATA>',
    '<USER_SETTINGS_CHANGE>Model changed</USER_SETTINGS_CHANGE>',
  ].join('\n');
  assert.equal(stripAntigravityTags(raw), '帮我重构一下解析器逻辑，\n支持增量读取。');
});

test('parseTranscriptIncremental segments turns, counts edit_file/write_file, reads full log on truncation, and respects privacy', () => {
  const dir = makeTempDir();
  const transcriptPath = path.join(dir, 'transcript.jsonl');
  const fullPath = path.join(dir, 'transcript_full.jsonl');

  const lines = [
    {
      step_index: 0,
      source: 'USER_EXPLICIT',
      type: 'USER_INPUT',
      created_at: '2026-12-31T06:00:00Z',
      content: `<USER_REQUEST>${'这是一段很长很长的用户提问内容用来测试截断到四十个字符是否生效以及隐私保护'.repeat(2)}</USER_REQUEST>`,
    },
    {
      step_index: 1,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      created_at: '2026-12-31T06:00:02Z',
      model: 'gemini-helium-high',
      input_tokens: 20000,
      cache_read_tokens: 50000,
      output_tokens: 300,
      thinking: 'SECRET_THINKING_TEXT_MUST_NOT_BE_PERSISTED',
      tool_calls: [
        { name: 'read_file', args: { Path: JSON.stringify('src/index.ts') } },
        { name: 'read_file', args: { Path: JSON.stringify('src/index.ts') } }, // duplicate read in same turn
        { name: 'search_web', args: { query: JSON.stringify('esbuild singlefile') } },
        { name: 'invoke_subagent', args: { TypeName: JSON.stringify('browser'), Prompt: JSON.stringify('check page') } },
      ],
    },
    {
      step_index: 2,
      source: 'MODEL',
      type: 'GENERIC',
      created_at: '2026-12-31T06:00:05Z',
      truncated_fields: ['content'],
      content: 'short truncated',
    },
    {
      step_index: 3,
      source: 'MODEL',
      type: 'GENERIC',
      created_at: '2026-12-31T06:00:06Z',
      content: 'x'.repeat(2048),
    },
    {
      step_index: 4,
      source: 'MODEL',
      type: 'GENERIC',
      created_at: '2026-12-31T06:00:07Z',
      content: 'search results',
    },
    {
      step_index: 5,
      source: 'MODEL',
      type: 'GENERIC',
      created_at: '2026-12-31T06:00:08Z',
      content: 'subagent started',
    },
    {
      step_index: 6,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      created_at: '2026-12-31T06:00:10Z',
      model: 'gemini-helium-high',
      input_tokens: 5000,
      cache_read_tokens: 20000,
      output_tokens: 500,
      tool_calls: [
        {
          name: 'edit_file',
          args: {
            Path: JSON.stringify('src/index.ts'),
            Target: JSON.stringify('old1\nold2'),
            Replacement: JSON.stringify('new1\nnew2\nnew3\nnew4'),
          },
        },
        {
          name: 'edit_file',
          args: {
            Path: JSON.stringify('src/index.test.ts'),
            Edits: JSON.stringify([
              { Target: 't1', Replacement: 't1\nt2' },
              { Target: 't3', Replacement: 't3\nt4\nt5' },
            ]),
          },
        },
        {
          name: 'write_file',
          args: {
            Path: JSON.stringify('README.md'),
            Content: JSON.stringify('# Title\nline2\nline3'),
          },
        },
        {
          name: 'run_command',
          args: { CommandLine: JSON.stringify('npm test') },
        },
        {
          name: 'run_command',
          args: { CommandLine: JSON.stringify('git status') },
        },
      ],
    },
    { step_index: 7, source: 'MODEL', type: 'GENERIC', created_at: '2026-12-31T06:00:11Z', content: 'ok' },
    { step_index: 8, source: 'MODEL', type: 'GENERIC', created_at: '2026-12-31T06:00:12Z', content: 'ok' },
    { step_index: 9, source: 'MODEL', type: 'GENERIC', created_at: '2026-12-31T06:00:13Z', content: 'ok' },
    {
      step_index: 10,
      source: 'MODEL',
      type: 'GENERIC',
      created_at: '2026-12-31T06:00:20Z',
      exit_code: 1,
      content: 'test failed',
    },
    {
      step_index: 11,
      source: 'MODEL',
      type: 'GENERIC',
      created_at: '2026-12-31T06:00:21Z',
      exit_code: 0,
      content: 'clean',
    },
    {
      step_index: 12,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      created_at: '2026-12-31T06:00:32Z',
      model: 'gemini-helium-high',
      input_tokens: 1000,
      cache_read_tokens: 25000,
      output_tokens: 200,
      content: '全部修改完成，请查看测试结果。',
    },
  ];

  const fullLines = lines.map((entry) =>
    entry.step_index === 2
      ? { ...entry, content: 'A'.repeat(10240) }
      : entry,
  );

  fs.writeFileSync(transcriptPath, lines.map((l) => JSON.stringify(l)).join('\n') + '\n', 'utf8');
  fs.writeFileSync(fullPath, fullLines.map((l) => JSON.stringify(l)).join('\n') + '\n', 'utf8');

  const record = parseTranscriptIncremental(transcriptPath, { conversationId: 'conv-1', includePromptPreview: true });
  assert.equal(record.turns.length, 1);
  const t = record.turns[0];

  assert.equal(t.turnIndex, 0);
  assert.equal(t.aiDurationSec, 32);
  assert.equal(t.modelCallCount, 3);
  assert.equal(t.toolCallCount, 9);
  assert.equal(t.inputTokens, 26000);
  assert.equal(t.cacheReadTokens, 95000);
  assert.equal(t.outputTokens, 1000);
  assert.equal(t.uniqueFilesRead, 1);
  // First read: 10240 bytes (10 KB) from transcript_full; second read same file: 2048 bytes (2 KB) * 0.25 = 0.5 KB
  assert.ok(Math.abs(t.readEffectiveKB - 10.5) < 0.01, `expected ~10.5 KB, got ${t.readEffectiveKB}`);
  assert.equal(t.webSearches, 1);
  assert.equal(t.browserActions, 1);
  assert.equal(t.subagentCalls, 1);
  assert.equal(t.heavyCmds, 1);
  assert.equal(t.lightCmds, 1);
  assert.equal(t.commandsFailed, 1);
  assert.equal(t.editVerifyLoops, 1);
  assert.equal(t.filesTouched.length, 3);
  assert.deepEqual(t.filesTouched[0], { bucket: 'code', addedLines: 4, removedLines: 2, editedBlocks: 1 });
  assert.deepEqual(t.filesTouched[1], { bucket: 'test', addedLines: 5, removedLines: 2, editedBlocks: 2 });
  assert.deepEqual(t.filesTouched[2], { bucket: 'config_doc', addedLines: 3, removedLines: 0, editedBlocks: 1 });
  assert.equal(t.thinkingChars, 'SECRET_THINKING_TEXT_MUST_NOT_BE_PERSISTED'.length);
  assert.equal(t.responseChars, '全部修改完成，请查看测试结果。'.length);
  assert.ok(t.promptPreview.length <= 41); // 40 chars + optional ellipsis
  assert.ok(!JSON.stringify(record).includes('SECRET_THINKING_TEXT_MUST_NOT_BE_PERSISTED'));
  assert.ok(deriveConversationTitle(record.turns).length > 0);

  // includePromptPreview: false clears preview
  const privateRec = parseTranscriptIncremental(transcriptPath, { conversationId: 'conv-1', includePromptPreview: false });
  assert.equal(privateRec.turns[0].promptPreview, '');
});

test('Review Focus #1: malformed trailing line is skipped and retried cleanly after completion', () => {
  const dir = makeTempDir();
  const transcriptPath = path.join(dir, 'transcript.jsonl');

  const first = JSON.stringify({
    step_index: 0,
    source: 'USER_EXPLICIT',
    type: 'USER_INPUT',
    created_at: '2026-12-31T06:00:00Z',
    content: '<USER_REQUEST>第一轮</USER_REQUEST>',
  });
  const secondFull = JSON.stringify({
    step_index: 1,
    source: 'MODEL',
    type: 'PLANNER_RESPONSE',
    created_at: '2026-12-31T06:00:05Z',
    output_tokens: 100,
    content: '回答完毕',
  });
  const half = secondFull.slice(0, 25);

  fs.writeFileSync(transcriptPath, `${first}\n${half}`, 'utf8');
  const rec1 = parseTranscriptIncremental(transcriptPath, { conversationId: 'c1' });
  assert.equal(rec1.turns.length, 1);
  assert.equal(rec1.turns[0].modelCallCount, 0);

  // Complete the line and re-parse incrementally
  fs.writeFileSync(transcriptPath, `${first}\n${secondFull}\n`, 'utf8');
  const rec2 = parseTranscriptIncremental(transcriptPath, { conversationId: 'c1', previous: rec1 });
  assert.equal(rec2.turns.length, 1);
  assert.equal(rec2.turns[0].modelCallCount, 1);
  assert.equal(rec2.turns[0].responseChars, 4);
  assert.equal(rec2.turns[0].aiDurationSec, 5);
});

test('Review Focus #3: shrinking transcript triggers full re-parse', () => {
  const dir = makeTempDir();
  const transcriptPath = path.join(dir, 'transcript.jsonl');

  const turn1 = JSON.stringify({
    step_index: 0,
    source: 'USER_EXPLICIT',
    type: 'USER_INPUT',
    created_at: '2026-12-31T06:00:00Z',
    content: '<USER_REQUEST>旧问题一</USER_REQUEST>',
  });
  const turn2 = JSON.stringify({
    step_index: 1,
    source: 'USER_EXPLICIT',
    type: 'USER_INPUT',
    created_at: '2026-12-31T06:01:00Z',
    content: '<USER_REQUEST>旧问题二，凑长度让文件明显更大一些</USER_REQUEST>',
  });
  fs.writeFileSync(transcriptPath, `${turn1}\n${turn2}\n`, 'utf8');
  const rec1 = parseTranscriptIncremental(transcriptPath, { conversationId: 'c-shrink' });
  assert.equal(rec1.turns.length, 2);

  const fresh = JSON.stringify({
    step_index: 0,
    source: 'USER_EXPLICIT',
    type: 'USER_INPUT',
    created_at: '2026-12-31T07:00:00Z',
    content: '<USER_REQUEST>新</USER_REQUEST>',
  });
  fs.writeFileSync(transcriptPath, `${fresh}\n`, 'utf8');
  const rec2 = parseTranscriptIncremental(transcriptPath, { conversationId: 'c-shrink', previous: rec1 });
  assert.equal(rec2.turns.length, 1);
  assert.equal(rec2.turns[0].promptPreview, '新');
});

test('safeParseTextArg unwraps only JSON-encoded strings and preserves raw JSON objects/arrays', () => {
  assert.equal(safeParseTextArg('"hello\\nworld"'), 'hello\nworld');
  assert.equal(safeParseTextArg('{"a": 1,\n"b": 2}'), '{"a": 1,\n"b": 2}');
  assert.equal(safeParseTextArg('[\n  1,\n  2\n]'), '[\n  1,\n  2\n]');
  assert.equal(safeParseTextArg('plain text'), 'plain text');
  assert.equal(safeParseTextArg(42), 42);
});

test('classifyFileBucket handles root-relative dist/, node_modules/, tests/, and __tests__/', () => {
  assert.equal(classifyFileBucket('dist/bundle.js'), 'low_signal');
  assert.equal(classifyFileBucket('node_modules/a/index.js'), 'low_signal');
  assert.equal(classifyFileBucket('distribute/app.js'), 'code');

  assert.equal(classifyFileBucket('tests/helper.ts'), 'test');
  assert.equal(classifyFileBucket('__tests__/setup.ts'), 'test');
  assert.equal(classifyFileBucket('contests/problem.ts'), 'code');
});

test('ERROR_MESSAGE consumes pendingTools without desyncing subsequent GENERIC results and guards null tool_calls', () => {
  const dir = makeTempDir();
  try {
    const transcriptPath = path.join(dir, 'transcript.jsonl');
    const lines = [
      {
        step_index: 0,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        created_at: '2026-12-31T06:00:00Z',
        content: '<USER_REQUEST>对齐测试</USER_REQUEST>',
      },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-31T06:00:01Z',
        tool_calls: [
          null,
          'invalid',
          { name: 'read_file', args: { Path: 'missing.ts' } },
          { name: 'run_command', args: { CommandLine: 'npm test' } },
          { name: 'read_file', args: { Path: 'big.ts' } },
        ],
      },
      {
        step_index: 2,
        source: 'MODEL',
        type: 'ERROR_MESSAGE',
        created_at: '2026-12-31T06:00:02Z',
        content: 'file not found',
      },
      {
        step_index: 3,
        source: 'MODEL',
        type: 'GENERIC',
        created_at: '2026-12-31T06:00:03Z',
        exit_code: 1,
        content: 'failed',
      },
      {
        step_index: 4,
        source: 'MODEL',
        type: 'GENERIC',
        created_at: '2026-12-31T06:00:04Z',
        content: 'x'.repeat(20 * 1024),
      },
      {
        step_index: 5,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-31T06:00:05Z',
        tool_calls: [{ name: 'run_command', args: { CommandLine: 'echo boom' } }],
      },
      {
        step_index: 6,
        source: 'MODEL',
        type: 'ERROR_MESSAGE',
        created_at: '2026-12-31T06:00:06Z',
        content: 'command failed to launch',
      },
    ];

    fs.writeFileSync(transcriptPath, lines.map((l) => JSON.stringify(l)).join('\n') + '\n', 'utf8');
    const rec = parseTranscriptIncremental(transcriptPath, { conversationId: 'c-err-align' });
    const t = rec.turns[0];
    assert.equal(t.toolCallCount, 4);
    assert.equal(t.commandsFailed, 2);
    assert.equal(t.uniqueFilesRead, 1);
    assert.ok(t.readEffectiveKB >= 19.9 && t.readEffectiveKB <= 20.1, `got ${t.readEffectiveKB}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('write_file and edit_file count lines accurately for raw JSON object/array text args', () => {
  const dir = makeTempDir();
  try {
    const transcriptPath = path.join(dir, 'transcript.jsonl');
    const rawJsonObj = '{\n  "name": "demo",\n  "version": "1.0.0"\n}';
    const rawJsonArr = '[\n  "a",\n  "b"\n]';
    const lines = [
      {
        step_index: 0,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        created_at: '2026-12-31T06:00:00Z',
        content: '<USER_REQUEST>写 JSON</USER_REQUEST>',
      },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-31T06:00:01Z',
        tool_calls: [
          { name: 'write_file', args: { Path: 'package.json', Content: rawJsonObj } },
          { name: 'edit_file', args: { Path: 'arr.json', Target: '[\n  "a"\n]', Replacement: rawJsonArr } },
          {
            name: 'edit_file',
            args: {
              Path: 'edits.json',
              Edits: JSON.stringify([{ Target: '{"x":1}', Replacement: '{\n  "x": 2\n}' }]),
            },
          },
        ],
      },
    ];

    fs.writeFileSync(transcriptPath, lines.map((l) => JSON.stringify(l)).join('\n') + '\n', 'utf8');
    const rec = parseTranscriptIncremental(transcriptPath, { conversationId: 'c-raw-json' });
    const t = rec.turns[0];
    assert.deepEqual(t.filesTouched[0], { bucket: 'config_doc', addedLines: 4, removedLines: 0, editedBlocks: 1 });
    assert.deepEqual(t.filesTouched[1], { bucket: 'config_doc', addedLines: 4, removedLines: 3, editedBlocks: 1 });
    assert.deepEqual(t.filesTouched[2], { bucket: 'config_doc', addedLines: 3, removedLines: 1, editedBlocks: 1 });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('parseTranscriptIncremental reads only appended slice via fd without readFileSync on transcript.jsonl', () => {
  const dir = makeTempDir();
  try {
    const transcriptPath = path.join(dir, 'transcript.jsonl');
    const turn1 = JSON.stringify({
      step_index: 0,
      source: 'USER_EXPLICIT',
      type: 'USER_INPUT',
      created_at: '2026-12-31T06:00:00Z',
      content: '<USER_REQUEST>中文第一轮🚀</USER_REQUEST>',
    });
    const turn2 = JSON.stringify({
      step_index: 1,
      source: 'USER_EXPLICIT',
      type: 'USER_INPUT',
      created_at: '2026-12-31T06:01:00Z',
      content: '<USER_REQUEST>中文第二轮</USER_REQUEST>',
    });
    fs.writeFileSync(transcriptPath, `${turn1}\r\n${turn2}\r\n`, 'utf8');
    const rec1 = parseTranscriptIncremental(transcriptPath, { conversationId: 'c-inc' });
    assert.equal(rec1.turns.length, 2);
    assert.ok(rec1.parsedByteOffset > 0);

    const turn3 = JSON.stringify({
      step_index: 2,
      source: 'USER_EXPLICIT',
      type: 'USER_INPUT',
      created_at: '2026-12-31T06:02:00Z',
      content: '<USER_REQUEST>中文第三轮</USER_REQUEST>',
    });
    fs.appendFileSync(transcriptPath, `${turn3}\r\n`, 'utf8');

    const origReadFileSync = fs.readFileSync;
    const origReadSync = fs.readSync;
    let readFileSyncCalledForTranscript = false;
    let maxBytesRequested = 0;

    fs.readFileSync = ((p: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
      if (typeof p === 'string' && path.resolve(p) === path.resolve(transcriptPath)) {
        readFileSyncCalledForTranscript = true;
      }
      return origReadFileSync(p, ...(rest as [BufferEncoding]));
    }) as typeof fs.readFileSync;
    fs.readSync = ((fd: number, buffer: NodeJS.ArrayBufferView, offset?: number, length?: number, position?: fs.ReadPosition | null) => {
      if (typeof length === 'number' && length > maxBytesRequested) {
        maxBytesRequested = length;
      }
      return origReadSync(fd, buffer, offset ?? 0, length ?? buffer.byteLength, position ?? null);
    }) as typeof fs.readSync;

    try {
      const rec2 = parseTranscriptIncremental(transcriptPath, { conversationId: 'c-inc', previous: rec1 });
      assert.equal(rec2.turns.length, 3);
      assert.equal(rec2.turns[0].promptPreview, '中文第一轮🚀');
      assert.equal(rec2.turns[1].promptPreview, '中文第二轮');
      assert.equal(rec2.turns[2].promptPreview, '中文第三轮');
      assert.equal(readFileSyncCalledForTranscript, false);
      const totalSize = fs.statSync(transcriptPath).size;
      assert.equal(maxBytesRequested, totalSize - rec1.parsedByteOffset);
      assert.ok(maxBytesRequested < totalSize);
    } finally {
      fs.readFileSync = origReadFileSync;
      fs.readSync = origReadSync;
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
