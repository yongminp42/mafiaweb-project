import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { MAX_GAMEPLAY_VIDEO_COVERAGE_SHORTFALL_MS, getGameplayVideoCoverage,
  pageVideoContextOptions, startPageVideoRecorder, closeVideoContexts } from '../e2e/page-video.js';
import { ensureNativeVideoBundle } from '../../scripts/qa/ensure-native-video.mjs';

// These fake videos and manifests are disposable unit fixtures. Real QA runs still
// pass their required output/test_output directory to the recorder.
const root = path.join(tmpdir(), 'mafiagame-native-video-unit-' + randomUUID());

after(async () => {
  await rm(root, { recursive: true, force: true });
});

test('native recording options override disabled caller recording and isolate every context', () => {
  const first = pageVideoContextOptions(root, { baseURL: 'http://localhost:8080', recordVideo: undefined });
  const second = pageVideoContextOptions(root);
  assert.equal(first.baseURL, 'http://localhost:8080');
  assert.deepEqual(first.recordVideo.size, { width: 1440, height: 1000 });
  assert.notEqual(first.recordVideo.dir, second.recordVideo.dir);
  assert.ok(first.recordVideo.dir.startsWith(root + path.sep));
});

function fixture({ closed = false, validHeader = true, duration = 60 } = {}) {
  const events = [];
  const context = { browser: () => ({}), close: async () => { events.push('close'); } };
  let fakeNow;
  return { events, page: {
    isClosed: () => closed, context: () => context,
    url: () => 'http://qa-unit.local/room',
    video: () => ({ saveAs: async file => {
      assert.deepEqual(events, ['close']);
      events.push('save');
      await writeFile(file, Buffer.concat([Buffer.from(validHeader ? [0x1a, 0x45, 0xdf, 0xa3] : [0,0,0,0]), Buffer.alloc(1200)]));
    } })
  }, now: () => fakeNow ?? performance.now(), setNow: value => { fakeNow = value; },
  advance: value => { fakeNow += value; },
  validateVideo: async () => ({ status: 'PASS', durationSeconds: duration, width: 1440, height: 1000, decodedFrame: true, presentedFrames: 1 }) };
}

test('duration coverage accepts pre/post-roll and only blocks a material video shortfall', () => {
  const observedRegressionClip = getGameplayVideoCoverage(78.48, 75_419.5892);
  assert.ok(observedRegressionClip.durationDifferenceMs > 1_500);
  assert.ok(observedRegressionClip.durationSurplusMs > 3_000);
  assert.equal(observedRegressionClip.coverageShortfallMs, 0);
  assert.equal(observedRegressionClip.coverageToleranceMs, MAX_GAMEPLAY_VIDEO_COVERAGE_SHORTFALL_MS);
  assert.equal(getGameplayVideoCoverage(4.5, 5_000).coverageShortfallMs, 500);
  assert.equal(getGameplayVideoCoverage(4.499, 5_000).coverageShortfallMs, 501);
});

test('native finalization closes context before save and stops exactly once', async () => {
  const f = fixture();
  const videoPath = path.join(root, 'success.webm');
  const recorder = await startPageVideoRecorder({ ...f, videoPath });
  const first = recorder.stop();
  assert.equal(recorder.stop(), first);
  const result = await first;
  assert.deepEqual(f.events, ['close', 'save']);
  assert.equal(result.captureSource, 'playwright-recordVideo');
  assert.equal(JSON.parse(await readFile(recorder.manifestPath)).status, 'PASS');
  await assert.rejects(startPageVideoRecorder({ ...fixture(), videoPath }), /overwrite/);
});

test('initial document setup is included in capture timing; application routes are preserved', async () => {
  const f = fixture();
  const setup = [];
  f.setNow(0);
  f.page.url = () => 'about:blank';
  f.page.goto = async (url, options) => {
    assert.match(url, /^data:text\/html,/);
    assert.equal(options.waitUntil, 'load');
    setup.push('navigate');
    f.advance(1_000);
  };
  f.page.screenshot = async () => { setup.push('paint'); f.advance(1_000); };
  const recorder = await startPageVideoRecorder({ ...f, videoPath: path.join(root, 'initial-document.webm') });
  assert.deepEqual(setup, ['navigate', 'paint']);
  f.advance(3_000);
  const result = await recorder.stop();
  assert.equal(result.captureElapsedMs, 5_000);
  assert.equal(result.durationSurplusMs, 55_000);
  const existing = fixture();
  existing.page.goto = async () => { assert.fail('Existing application page must not be navigated'); };
  await (await startPageVideoRecorder({ ...existing, videoPath: path.join(root, 'existing-document.webm') })).stop();
});

test('non-finite or failed playback evidence cannot become a PASS manifest', async () => {
  for (const [name, overrides] of [['nan', { durationSeconds: NaN }], ['infinite', { width: Infinity }],
    ['undecoded', { decodedFrame: false }], ['failed', { status: 'BLOCKED' }]]) {
    const f = fixture();
    const valid = f.validateVideo;
    f.validateVideo = async () => ({ ...await valid(), ...overrides });
    const recorder = await startPageVideoRecorder({ ...f, videoPath: path.join(root, `invalid-${name}.webm`) });
    await assert.rejects(recorder.stop(), /playback evidence is invalid/);
    assert.equal(JSON.parse(await readFile(recorder.manifestPath)).status, 'BLOCKED');
  }
});

test('evidence attachment failure preserves the functional error and still closes every context', async () => {
  const source = await readFile('test/e2e/mafia-mvp.spec.js', 'utf8');
  const body = source.slice(source.indexOf('async function finalizeScenarioEvidence('), source.indexOf('async function sendRawRoomMessage('));
  const calls = [];
  const videoError = new Error('video failed');
  const attachmentError = new Error('attachment failed');
  const finalize = new Function('captureFinalScenarioScreenshot', 'saveScenarioVideo', 'shouldCaptureVideo',
    'saveGameplayVideoValidation', 'closeVideoContexts', 'test', 'console', `${body}; return finalizeScenarioEvidence;`)(
      async () => {}, async () => { throw videoError; }, () => true, async () => {},
      async () => { calls.push('cleanup'); }, { info: () => ({ attach: async () => { throw attachmentError; } }) },
      { error: (...args) => { calls.push(args); } });
  await finalize({ primaryError: new Error('original assertion failed'), contexts: [] });
  assert.equal(calls[0], 'cleanup');
  assert.match(calls[1][1], /video failed/);
  await assert.rejects(finalize({ contexts: [] }), error => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, [videoError, attachmentError]);
    return true;
  });
});

test('disabled recording is refused without any fallback', async () => {
  await assert.rejects(startPageVideoRecorder({ page: { isClosed: () => false, video: () => null }, videoPath: path.join(root, 'disabled.webm') }), /recordVideo/);
});

test('an observer recorded from setup can be selected at finalization without overwriting evidence', async () => {
  const f = fixture();
  const recorder = await startPageVideoRecorder({ ...f, videoPath: path.join(root, 'candidate.webm') });
  const chosen = path.join(root, 'selected-observer.webm');
  const result = await recorder.stop(chosen);
  assert.equal(result.videoPath, chosen);
  assert.equal(result.ebml, '1A-45-DF-A3');
  assert.deepEqual(JSON.parse(await readFile(chosen + '.validation.json')), result);
  const another = await startPageVideoRecorder({ ...fixture(), videoPath: path.join(root, 'other-candidate.webm') });
  await assert.rejects(another.stop(chosen), /overwrite/);
});

test('context cleanup attempts every context and exposes finalization errors', async () => {
  const calls = [];
  await assert.rejects(closeVideoContexts([
    { close: async () => { calls.push(1); throw new Error('native flush failed'); } },
    { close: async () => { calls.push(2); } }
  ]), AggregateError);
  assert.deepEqual(calls, [1, 2]);
});

test('corrupt video and early closure produce BLOCKED evidence', async () => {
  for (const [name, settings] of [['corrupt', { validHeader: false }], ['closed', { closed: true }]]) {
    const f = fixture(settings);
    // Closed-page check at finalization, rather than startup.
    let closing = false;
    if (name === 'closed') f.page.isClosed = () => closing;
    const recorder = await startPageVideoRecorder({ ...f, videoPath: path.join(root, name + '.webm') });
    closing = true;
    await assert.rejects(recorder.stop());
    const manifest = JSON.parse(await readFile(recorder.manifestPath));
    assert.equal(manifest.status, 'BLOCKED');
  }
});

test('a video ending beyond the coverage tolerance produces BLOCKED evidence', async () => {
  const f = fixture({ duration: 4.499 });
  f.setNow(0);
  const recorder = await startPageVideoRecorder({ ...f, videoPath: path.join(root, 'shortfall.webm') });
  f.advance(5_000);
  await assert.rejects(recorder.stop(), /501\.0ms before the measured capture interval/);
  const manifest = JSON.parse(await readFile(recorder.manifestPath));
  assert.equal(manifest.status, 'BLOCKED');
  assert.equal(manifest.playback.durationSeconds, 4.499);
  assert.equal(manifest.coverageShortfallMs, 501);
  assert.equal(manifest.coverageToleranceMs, 500);
});

test('QA recording paths cannot capture the machine display or launch external encoders', async () => {
  for (const file of ['test/e2e/page-video.js', 'playwright.config.js', 'docs/QA_scripts/MAFIAGAME_QA_TEST_EXECUTION_SCRIPT.md']) {
    const source = await readFile(file, 'utf8');
    if (file === 'test/e2e/page-video.js') assert.doesNotMatch(source, /child_process/);
    assert.doesNotMatch(source, /gdigrab|getDisplayMedia|desktop-recorder|ffmpeg-page-video|FFMPEG_PATH|FFPROBE_PATH/);
  }
  await assert.rejects(readFile('scripts/qa/desktop-recorder.mjs'), { code: 'ENOENT' });
  const agents = await readFile('AGENTS.md', 'utf8');
  assert.match(agents, /화면 공유 캡처는 금지/);
});

test('only missing Playwright recording bundles trigger installation', async () => {
  const stdout = 'Chrome for Testing 153.0.8010.12 (playwright chromium v1243)\n  Install location: C:/native-cache/chromium-1243\nFFmpeg (playwright ffmpeg v1011)\n  Install location: C:/native-cache/ffmpeg-1011\nWinldd (playwright winldd v1007)\n  Install location: C:/native-cache/winldd-1007\n';
  const calls = [];
  let present = false;
  const execute = async (args, browserCachePath) => {
    calls.push({ args, browserCachePath });
    if (!args.includes('--dry-run')) present = true;
    return { code: 0, stdout };
  };
  const oldBrowserPath = process.env.PLAYWRIGHT_BROWSERS_PATH;
  process.env.PLAYWRIGHT_BROWSERS_PATH = 'qa-test-browser-cache';
  const cachePath = path.resolve('qa-test-browser-cache');
  const exists = async file => isFixtureChromium(file) || present;
  try {
    const result = await ensureNativeVideoBundle({ execute, exists });
    assert.equal(result.installed, true);
    assert.equal(result.browserCachePath, cachePath);
    assert.equal(path.basename(result.paths[1]), 'PrintDeps.exe');
    assert.deepEqual(calls[1].args, ['install', 'ffmpeg', '--no-remove', '--no-progress']);
    assert.equal(calls[0].browserCachePath, cachePath);
    assert.equal(calls[1].browserCachePath, cachePath);
    present = false;
    calls.length = 0;
    await assert.rejects(ensureNativeVideoBundle({ execute, exists, allowInstall: false }), /read-only environment inspection/);
    assert.equal(calls.length, 1);
    assert.ok(calls[0].args.includes('--dry-run'));
    calls.length = 0;
    assert.equal((await ensureNativeVideoBundle({ execute, exists: async () => true })).installed, false);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].browserCachePath, cachePath);
  } finally {
    if (oldBrowserPath === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH;
    else process.env.PLAYWRIGHT_BROWSERS_PATH = oldBrowserPath;
  }
});

test('bundle installation failure and missing post-install binary remain blocked', async () => {
  const stdout = 'Chrome for Testing 153.0.8010.12 (playwright chromium v1243)\n  Install location: C:/native-cache/chromium-1243\nFFmpeg (playwright ffmpeg v1011)\n  Install location: C:/native-cache/ffmpeg-1011\nWinldd (playwright winldd v1007)\n  Install location: C:/native-cache/winldd-1007\n';
  const oldBrowserPath = process.env.PLAYWRIGHT_BROWSERS_PATH;
  process.env.PLAYWRIGHT_BROWSERS_PATH = 'qa-test-browser-cache';
  const exists = async file => isFixtureChromium(file);
  try {
  for (const code of [1, 0]) {
    await assert.rejects(ensureNativeVideoBundle({ execute: async args => ({ code: args.includes('--dry-run') ? 0 : code, stdout }), exists }), /failed|unavailable/);
  }
  await assert.rejects(ensureNativeVideoBundle({ execute: async () => ({ code: 0, stdout: 'unexpected inventory' }) }), /No accessible Playwright cache/);
  } finally {
    if (oldBrowserPath === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH;
    else process.env.PLAYWRIGHT_BROWSERS_PATH = oldBrowserPath;
  }
});

function isFixtureChromium(file) {
  const executable = process.platform === 'win32' ? path.join('chrome-win64', 'chrome.exe')
    : process.platform === 'darwin' ? path.join('chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium')
    : path.join('chrome-linux', 'chrome');
  return file.includes('chromium-1243') && file.endsWith(executable);
}

test('successful bundle installation cannot pass a failed or incomplete post-install inspection', async () => {
  const inventory = 'Chromium (playwright chromium v1243)\n  Install location: /qa-fixture/chromium-1243\nFFmpeg (playwright ffmpeg v1011)\n  Install location: /qa-fixture/ffmpeg-1011\nWinldd (playwright winldd v1007)\n  Install location: /qa-fixture/winldd-1007\n';
  const previousCache = process.env.PLAYWRIGHT_BROWSERS_PATH;
  process.env.PLAYWRIGHT_BROWSERS_PATH = 'qa-test-browser-cache';
  try {
    for (const postInstall of [
      { code: 1, stdout: inventory }, { code: 0, stdout: 'unexpected inventory' },
      { code: 0, stdout: inventory, timedOut: true },
      { code: 0, stdout: inventory, signal: 'SIGTERM' },
      { code: 0, stdout: inventory, spawnError: 'fixture failure' },
      { code: 0, stdout: inventory.split('Winldd')[0] }
    ]) {
      let installed = false;
      await assert.rejects(ensureNativeVideoBundle({
        execute: async args => {
          if (!args.includes('--dry-run')) { installed = true; return { code: 0, stdout: '' }; }
          return installed ? postInstall : { code: 0, stdout: inventory };
        },
        exists: async file => isFixtureChromium(file) || installed
      }), /post-install inspection failed/);
    }
  } finally {
    if (previousCache === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH;
    else process.env.PLAYWRIGHT_BROWSERS_PATH = previousCache;
  }
});
