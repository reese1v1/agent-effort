import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PRESETS,
  DEFAULT_DAILY_RATES,
  DEFAULT_SETTINGS,
  clampMultiplier,
  clampDailyRate,
  resolveMultipliers,
  normalizeSettings,
} from '../src/presets.ts';

test('PRESETS defines exact 4+1 skill-level presets and multipliers', () => {
  assert.deepEqual(
    PRESETS.map((p) => p.id),
    ['rookie', 'normal', 'senior', 'god', 'custom'],
  );

  const byId = Object.fromEntries(PRESETS.map((p) => [p.id, p]));
  assert.deepEqual(byId.rookie.multipliers, { coding: 2.2, reading: 2.5, debug: 3.2, writing: 1.8 });
  assert.deepEqual(byId.normal.multipliers, { coding: 1.0, reading: 1.0, debug: 1.0, writing: 1.0 });
  assert.deepEqual(byId.senior.multipliers, { coding: 0.62, reading: 0.55, debug: 0.48, writing: 0.68 });
  assert.deepEqual(byId.god.multipliers, { coding: 0.34, reading: 0.28, debug: 0.24, writing: 0.42 });
});

test('clampMultiplier enforces [0.1, 5.0] bounds and handles non-finite inputs', () => {
  assert.equal(clampMultiplier(0), 0.1);
  assert.equal(clampMultiplier(-3), 0.1);
  assert.equal(clampMultiplier(99), 5.0);
  assert.equal(clampMultiplier(Number.NaN), 1.0);
  assert.equal(clampMultiplier(Number.POSITIVE_INFINITY), 1.0);
  assert.equal(clampMultiplier(1.2345), 1.23);
});

test('normalizeSettings falls back to defaults on invalid preset and preserves custom multipliers', () => {
  assert.deepEqual(DEFAULT_SETTINGS, {
    activePreset: 'normal',
    customMultipliers: { coding: 1.0, reading: 1.0, debug: 1.0, writing: 1.0 },
    dailyRates: { ...DEFAULT_DAILY_RATES },
    showSalaryEstimate: true,
    showFunComparisons: true,
    includePromptPreview: true,
    includeSubagentEffort: false,
  });

  const invalid = normalizeSettings({ activePreset: 'wizard' as never });
  assert.equal(invalid.activePreset, 'normal');
  assert.equal(invalid.showSalaryEstimate, true);
  assert.equal(invalid.showFunComparisons, true);
  assert.equal(invalid.includePromptPreview, true);
  assert.equal(invalid.includeSubagentEffort, false);

  assert.equal(clampDailyRate(-100), 0);
  assert.equal(clampDailyRate(999999), 100000);
  assert.equal(clampDailyRate(Number.NaN), DEFAULT_DAILY_RATES.normal);
  assert.equal(clampDailyRate(1234.6), 1235);

  const custom = normalizeSettings({
    activePreset: 'custom',
    customMultipliers: { coding: 0.01, reading: 8, debug: 1.567, writing: Number.NaN },
  });
  assert.deepEqual(resolveMultipliers(custom), {
    coding: 0.1,
    reading: 5.0,
    debug: 1.57,
    writing: 1.0,
  });
});
