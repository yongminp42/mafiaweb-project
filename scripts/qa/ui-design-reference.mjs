import { readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const projectRoot = path.resolve(import.meta.dirname, '../..');
const contractPath = path.join(projectRoot, 'scripts/qa/ui-design-contract.json');
const imageExtensions = new Set(['.png', '.jpg', '.jpeg', '.webp']);
export const QA_COLOR_CHANNEL_TOLERANCE = 9;
// Alpha ranges from 0 to 1; scale the same 8-bit channel allowance accordingly.
export const QA_COLOR_ALPHA_TOLERANCE = QA_COLOR_CHANNEL_TOLERANCE / 255;

function normalizeColor(value) {
  let channels;
  let alpha;
  if (Array.isArray(value) && (value.length === 3 || value.length === 4)) {
    channels = value.map(Number);
    alpha = channels.length === 4 ? channels[3] / 255 : 1;
  } else if (typeof value === 'string' && /^rgba?\(/i.test(value.trim())) {
    channels = value.match(/[+-]?(?:\d+\.?\d*|\.\d+)/g)?.map(Number);
    alpha = channels?.[3] ?? 1;
  } else {
    return null;
  }

  if (!channels || (channels.length !== 3 && channels.length !== 4) ||
      channels.some(channel => !Number.isFinite(channel))) {
    return null;
  }
  return { rgb: channels.slice(0, 3), alpha };
}

export function compareColorValues(actual, expected) {
  const actualColor = normalizeColor(actual);
  const expectedColor = normalizeColor(expected);
  if (!actualColor || !expectedColor) return null;

  const rgbDifferences = actualColor.rgb.map((channel, index) =>
    Math.abs(channel - expectedColor.rgb[index]));
  const alphaDifference = Math.abs(actualColor.alpha - expectedColor.alpha);
  const alphaDifferenceOnRgbScale = alphaDifference * 255;
  return {
    rgbDifferences,
    alphaDifference,
    maxDifference: Math.max(...rgbDifferences, alphaDifferenceOnRgbScale),
    withinTolerance: rgbDifferences.every(difference =>
      difference <= QA_COLOR_CHANNEL_TOLERANCE) &&
      alphaDifference <= QA_COLOR_ALPHA_TOLERANCE + Number.EPSILON
  };
}

export function colorsWithinTolerance(actual, expected) {
  return compareColorValues(actual, expected)?.withinTolerance === true;
}

export async function loadDesignReferences(root = projectRoot) {
  const contract = JSON.parse(await readFile(path.join(root, 'scripts/qa/ui-design-contract.json'), 'utf8'));
  if (contract.schemaVersion !== 1 || contract.referenceDirectory !== 'design/') {
    throw new Error('BLOCKED: Unsupported UI design reference contract.');
  }
  const directory = await realpath(path.join(root, contract.referenceDirectory));
  const inventory = [];
  async function visit(folder) {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) await visit(file);
      else if (entry.isFile() && (imageExtensions.has(path.extname(file).toLowerCase()) || path.extname(file).toLowerCase() === '.pdf')) {
        const bytes = await readFile(file);
        inventory.push({ path: path.relative(root, file).replaceAll('\\', '/'), sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length });
      }
    }
  }
  await visit(directory);
  const references = [];
  for (const reference of contract.references) {
    const file = inventory.find(item => item.path === reference.path);
    if (!file || file.sha256 !== reference.sha256) {
      throw new Error(`BLOCKED: Missing or changed reviewed design reference: ${reference.path}. Review the image/PDF and update the contract explicitly; never regenerate it from the current UI.`);
    }
    const bytes = await readFile(path.join(root, reference.path));
    if (bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
        bytes.readUInt32BE(16) !== reference.referenceWidth || bytes.readUInt32BE(20) !== reference.referenceHeight) {
      throw new Error(`BLOCKED: Invalid reference image dimensions: ${reference.path}.`);
    }
    references.push({ ...reference, dataUrl: `data:image/png;base64,${bytes.toString('base64')}` });
  }
  return { contract, inventory, references };
}

export function compareDesignMeasurements(reference, expected, actual) {
  const checks = [];
  for (const name of ['pageBackground', 'participantSurface', 'chatSurface', 'readyCard']) {
    if (!expected[name]) continue;
    if (!actual[name]) {
      checks.push({ name, expected: expected[name], actual: null, status: 'FAIL', reason: 'A required live design landmark is missing.' });
      continue;
    }
    const comparison = compareColorValues(actual[name], expected[name]);
    if (!comparison) {
      checks.push({ name, expected: expected[name], actual: actual[name], status: 'FAIL', reason: 'A color measurement is invalid.' });
      continue;
    }
    checks.push({
      name,
      expected: expected[name],
      actual: actual[name],
      difference: comparison.maxDifference,
      rgbDifferences: comparison.rgbDifferences,
      alphaDifference: comparison.alphaDifference,
      tolerance: QA_COLOR_CHANNEL_TOLERANCE,
      alphaTolerance: QA_COLOR_ALPHA_TOLERANCE,
      status: comparison.withinTolerance ? 'PASS' : 'FAIL'
    });
  }
  const expectedShare = reference.layout.left[2] / (reference.layout.left[2] + reference.layout.chat[2]);
  const difference = Math.abs(expectedShare - actual.leftShare);
  checks.push({ name: 'desktopLeftColumnShare', expected: expectedShare, actual: actual.leftShare, difference, tolerance: reference.leftShareTolerance, status: difference <= reference.leftShareTolerance ? 'PASS' : 'FAIL' });
  return { status: checks.some(check => check.status === 'FAIL') ? 'FAIL' : 'PASS', checks };
}

async function main() {
  const [output] = process.argv.slice(2);
  if (!output) throw new Error('Usage: node scripts/qa/ui-design-reference.mjs <run-directory>/ui-design-preflight.json');
  const target = path.resolve(output);
  if (!/^output[\\/]test_output[\\/]\d{4}-\d{2}-\d{2}[\\/][^\\/]+[\\/][^\\/]+\.json$/.test(path.relative(projectRoot, target))) {
    throw new Error('Design evidence must use output/test_output/YYYY-MM-DD/<test-name>/.');
  }
  let result;
  try {
    const { contract, inventory, references } = await loadDesignReferences();
    result = { status: 'PASS', meaning: 'Reference readiness only; live UI comparison has NOT RUN.', contractPath: path.relative(projectRoot, contractPath).replaceAll('\\', '/'), inventory, references: references.map(({ dataUrl, ...reference }) => reference), unmappedScopes: contract.unmappedScopes };
  } catch (error) {
    result = { status: 'BLOCKED', reason: error.message, liveComparison: 'NOT RUN' };
    process.exitCode = 2;
  }
  await writeFile(target, `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx' });
  process.stdout.write(`UI design reference preflight: ${result.status}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 2; });
}
