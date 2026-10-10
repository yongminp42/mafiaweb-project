import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  compareDesignMeasurements,
  colorsWithinTolerance,
  loadDesignReferences,
  QA_COLOR_ALPHA_TOLERANCE,
  QA_COLOR_CHANNEL_TOLERANCE
} from '../../scripts/qa/ui-design-reference.mjs';

const reference = { leftShareTolerance: 0.035, layout: { left: [0, 0, 1800, 1500], chat: [0, 0, 814, 1500] } };
const expected = { pageBackground: [244, 246, 248], participantSurface: [244, 246, 248], chatSurface: [255, 255, 255], readyCard: [234, 241, 231] };
const actual = { ...expected, leftShare: 1800 / 2614 };

test('design comparison tolerates raster rounding but detects color and layout drift', () => {
  assert.equal(compareDesignMeasurements(reference, expected, { ...actual, readyCard: [234, 241, 230] }).status, 'PASS');
  const drift = compareDesignMeasurements(reference, expected, { ...actual, pageBackground: [255, 255, 255], leftShare: 0.48 });
  assert.equal(drift.status, 'FAIL');
  assert.deepEqual(drift.checks.filter(check => check.status === 'FAIL').map(check => check.name), ['pageBackground', 'desktopLeftColumnShare']);
});

test('global color tolerance applies to RGB and alpha channels', () => {
  assert.equal(QA_COLOR_CHANNEL_TOLERANCE, 9);
  assert.equal(QA_COLOR_ALPHA_TOLERANCE, 9 / 255);
  assert.equal(colorsWithinTolerance('rgba(244, 246, 248, 1)', 'rgba(253, 255, 255, 1)'), true);
  assert.equal(colorsWithinTolerance('rgba(244, 246, 248, 1)', 'rgba(254, 255, 255, 1)'), false);
  assert.equal(colorsWithinTolerance(`rgba(244, 246, 248, ${1 - 8 / 255})`, 'rgba(244, 246, 248, 1)'), true);
  assert.equal(colorsWithinTolerance(`rgba(244, 246, 248, ${1 - 9 / 255})`, 'rgba(244, 246, 248, 1)'), true);
  assert.equal(colorsWithinTolerance(`rgba(244, 246, 248, ${1 - 10 / 255})`, 'rgba(244, 246, 248, 1)'), false);
  assert.equal(colorsWithinTolerance([244, 246, 248, 247], [244, 246, 248, 255]), true);
  assert.equal(colorsWithinTolerance([244, 246, 248, 245], [244, 246, 248, 255]), false);
});

test('a missing ready card cannot silently pass a reviewed readiness comparison', () => {
  assert.equal(compareDesignMeasurements(reference, expected, { ...actual, readyCard: null }).status, 'FAIL');
  assert.equal(compareDesignMeasurements(reference, { ...expected, readyCard: null }, { ...actual, readyCard: null }).status, 'PASS');
});

test('reviewed image hashes detect changed references without approving the current page', async () => {
  const loaded = await loadDesignReferences();
  assert.equal(loaded.references.length, 2);
  assert.equal(loaded.inventory.filter(item => item.path.endsWith('.png')).length >= 2, true);
  const output = path.resolve('output/test_output', new Date().toISOString().slice(0, 10), 'ui-design-contract-unit');
  await mkdir(output, { recursive: true });
  const root = await mkdtemp(path.join(output, 'changed-reference-'));
  await mkdir(path.join(root, 'scripts/qa'), { recursive: true });
  await mkdir(path.join(root, 'design'), { recursive: true });
  const contract = JSON.parse(await readFile(new URL('../../scripts/qa/ui-design-contract.json', import.meta.url), 'utf8'));
  await writeFile(path.join(root, 'scripts/qa/ui-design-contract.json'), JSON.stringify(contract));
  for (const item of contract.references) {
    await writeFile(path.join(root, item.path), await readFile(path.resolve(item.path)));
  }
  await writeFile(path.join(root, contract.references[0].path), 'changed image');
  await assert.rejects(loadDesignReferences(root), /BLOCKED: Missing or changed reviewed design reference/);
});
