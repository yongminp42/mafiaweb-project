import { mkdir, readFile, stat, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const MAX_GAMEPLAY_VIDEO_COVERAGE_SHORTFALL_MS = 500;
const MAX_VIDEO_RANGE_RESPONSE_BYTES = 1024 * 1024;

export function getGameplayVideoCoverage(durationSeconds, captureElapsedMs) {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0
    || !Number.isFinite(captureElapsedMs) || captureElapsedMs < 0) {
    throw new Error('Video duration must be positive and capture time must be finite and non-negative.');
  }
  const durationMs = durationSeconds * 1000;
  if (!Number.isFinite(durationMs)) throw new Error('Video duration is outside the supported range.');
  const deltaMs = durationMs - captureElapsedMs;
  return {
    durationDifferenceMs: Math.abs(deltaMs),
    durationSurplusMs: Math.max(0, deltaMs),
    coverageShortfallMs: Math.max(0, -deltaMs),
    coverageToleranceMs: MAX_GAMEPLAY_VIDEO_COVERAGE_SHORTFALL_MS
  };
}

export function pageVideoContextOptions(directory, options = {}) {
  const size = options.viewport ?? { width: 1440, height: 1000 };
  return { ...options, recordVideo: { dir: path.resolve(directory, 'page-videos', randomUUID()), size } };
}

export async function closeVideoContexts(contexts) {
  const results = await Promise.allSettled(contexts.map(context => context.close()));
  const errors = results.filter(result => result.status === 'rejected').map(result => result.reason);
  if (errors.length) throw new AggregateError(errors, 'Native video context finalization failed.');
}

export async function startPageVideoRecorder({ page, videoPath, validateVideo = validateGameplayVideoInChromium,
  now = () => performance.now() } = {}) {
  if (!page || page.isClosed()) throw new Error('A live Playwright page is required.');
  const video = page.video();
  if (!video) throw new Error('Playwright recordVideo must be enabled before creating the page.');
  let outputPath = path.resolve(videoPath);
  let manifestPath = outputPath + '.validation.json';
  await mkdir(path.dirname(outputPath), { recursive: true });
  for (const file of [outputPath, manifestPath]) {
    if (await access(file).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; })) {
      throw new Error('Refusing to overwrite page video evidence: ' + file);
    }
  }
  // RecordVideo is active for the context. Include initial-document setup in the
  // capture clock so the measured interval does not start after video pre-roll.
  // Keep existing application pages intact and use only Playwright's native video.
  const startedAt = new Date().toISOString();
  const started = now();
  if (page.url() === 'about:blank') {
    await page.goto('data:text/html,<!doctype html><html><body></body></html>', { waitUntil: 'load' });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
  }
  const browser = page.context().browser();
  let stopTask;
  return {
    get videoPath() { return outputPath; },
    get manifestPath() { return manifestPath; },
    stop(destination = outputPath) {
      if (stopTask) return stopTask;
      stopTask = (async () => {
        const selectedPath = path.resolve(destination);
        if (selectedPath !== outputPath) {
          await mkdir(path.dirname(selectedPath), { recursive: true });
          for (const file of [selectedPath, selectedPath + '.validation.json']) {
            if (await access(file).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; })) {
              throw new Error('Refusing to overwrite page video evidence: ' + file);
            }
          }
          outputPath = selectedPath;
          manifestPath = outputPath + '.validation.json';
        }
        const endedAt = new Date().toISOString();
        const captureElapsedMs = now() - started;
        let playback;
        let durationDifferenceMs;
        let durationSurplusMs;
        let coverageShortfallMs;
        try {
          if (page.isClosed()) throw new Error('Required recording page closed before scenario finalization.');
          // Native video is finalized by closing its owning context before saveAs.
          await page.context().close();
          await video.saveAs(outputPath);
          const bytes = await readFile(outputPath);
          if (bytes.length <= 1024 || !bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) {
            throw new Error('Playwright video is empty or missing the WebM EBML signature.');
          }
          playback = await validateVideo(browser, outputPath);
          if (playback.status !== 'PASS' || playback.decodedFrame !== true
            || ![playback.durationSeconds, playback.width, playback.height, playback.presentedFrames]
              .every(value => Number.isFinite(value) && value > 0)) {
            throw new Error('Native page video playback evidence is invalid.');
          }
          const coverage = getGameplayVideoCoverage(playback.durationSeconds, captureElapsedMs);
          durationDifferenceMs = coverage.durationDifferenceMs;
          durationSurplusMs = coverage.durationSurplusMs;
          coverageShortfallMs = coverage.coverageShortfallMs;
          if (coverageShortfallMs > coverage.coverageToleranceMs) {
            throw new Error(`Native page video ends ${coverageShortfallMs.toFixed(1)}ms before the measured capture interval.`);
          }
          const result = { ...playback, path: outputPath, videoPath: outputPath, ebml: '1A-45-DF-A3', captureSource: 'playwright-recordVideo',
            startedAt, endedAt, captureElapsedMs, ...coverage, bytes: (await stat(outputPath)).size };
          await writeFile(manifestPath, JSON.stringify(result, null, 2), { flag: 'wx' });
          return result;
        } catch (error) {
          await writeFile(manifestPath, JSON.stringify({ status: 'BLOCKED', captureSource: 'playwright-recordVideo',
            videoPath: outputPath, startedAt, endedAt, captureElapsedMs, playback, durationDifferenceMs,
            durationSurplusMs, coverageShortfallMs,
            coverageToleranceMs: MAX_GAMEPLAY_VIDEO_COVERAGE_SHORTFALL_MS, error: error.message }, null, 2), { flag: 'wx' });
          throw error;
        }
      })();
      return stopTask;
    }
  };
}

export async function validateGameplayVideoInChromium(browser, videoPath) {
  const videoBytes = await readFile(videoPath);
  const page = await browser.newPage();
  const validationOrigin = 'http://qa-webm-validation.local';

  try {
    await page.route(`${validationOrigin}/**`, async route => {
      const requestPath = new URL(route.request().url()).pathname;
      if (requestPath === '/core-flow.webm') {
        const rangeHeader = route.request().headers().range;
        const rangeMatch = rangeHeader ? /^bytes=(\d+)-(\d*)$/.exec(rangeHeader) : null;
        if (rangeHeader && !rangeMatch) {
          await route.fulfill({
            status: 416,
            headers: { 'Content-Range': `bytes */${videoBytes.length}` },
            body: ''
          });
          return;
        }
        if (rangeMatch) {
          const rangeStart = Number(rangeMatch[1]);
          const requestedEnd = rangeMatch[2] ? Number(rangeMatch[2]) : videoBytes.length - 1;
        const rangeEnd = Math.min(
          requestedEnd,
          rangeStart + MAX_VIDEO_RANGE_RESPONSE_BYTES - 1,
          videoBytes.length - 1
        );
          if (rangeStart >= videoBytes.length || rangeEnd < rangeStart) {
            await route.fulfill({
              status: 416,
              headers: { 'Content-Range': `bytes */${videoBytes.length}` },
              body: ''
            });
            return;
          }
          const rangeBody = videoBytes.subarray(rangeStart, rangeEnd + 1);
          await route.fulfill({
            status: 206,
            contentType: 'video/webm',
            headers: {
              'Accept-Ranges': 'bytes',
              'Content-Range': `bytes ${rangeStart}-${rangeEnd}/${videoBytes.length}`,
              'Content-Length': String(rangeBody.length)
            },
            body: rangeBody
          });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'video/webm',
          headers: { 'Accept-Ranges': 'bytes', 'Content-Length': String(videoBytes.length) },
          body: videoBytes
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><video id="qa-video" muted playsinline preload="auto" src="/core-flow.webm"></video>'
      });
    });

    await page.goto(`${validationOrigin}/`);
    const playback = await page.locator('#qa-video').evaluate(async video => {
      await new Promise((resolve, reject) => {
        if (video.readyState >= HTMLMediaElement.HAVE_METADATA) {
          resolve();
          return;
        }
        const timeoutId = window.setTimeout(() => finish(new Error('WEBM metadata did not load within 10 seconds.')), 10_000);
        const onMetadata = () => finish();
        const onError = () => finish(new Error('WEBM metadata could not be loaded.'));
        function finish(error) {
          window.clearTimeout(timeoutId);
          video.removeEventListener('loadedmetadata', onMetadata);
          video.removeEventListener('error', onError);
          if (error) reject(error); else resolve();
        }
        video.addEventListener('loadedmetadata', onMetadata, { once: true });
        video.addEventListener('error', onError, { once: true });
      });

      const metadata = {
        durationSeconds: video.duration,
        width: video.videoWidth,
        height: video.videoHeight
      };
      if (!Number.isFinite(metadata.durationSeconds) || metadata.durationSeconds <= 0) {
        throw new Error(`WEBM duration is invalid: ${metadata.durationSeconds}`);
      }
      if (![metadata.width, metadata.height].every(value => Number.isFinite(value) && value > 0)) {
        throw new Error(`WEBM dimensions are invalid: ${metadata.width}x${metadata.height}`);
      }
      if (typeof video.requestVideoFrameCallback !== 'function') {
        throw new Error('Chromium does not expose requestVideoFrameCallback for WEBM decode validation.');
      }

      const decodedFrame = new Promise((resolve, reject) => {
        const timeoutId = window.setTimeout(() => reject(new Error('WEBM did not decode a video frame within 10 seconds.')), 10_000);
        video.requestVideoFrameCallback((_now, frame) => {
          window.clearTimeout(timeoutId);
          resolve({ presentedFrames: frame.presentedFrames, mediaTime: frame.mediaTime });
        });
      });
      video.muted = true;
      await video.play();
      const firstFrame = await decodedFrame;
      video.pause();
      if (!Number.isFinite(firstFrame.presentedFrames) || firstFrame.presentedFrames < 1) {
        throw new Error(`WEBM decoded-frame count is invalid: ${firstFrame.presentedFrames}`);
      }

      return {
        ...metadata,
        decodedFrame: true,
        presentedFrames: firstFrame.presentedFrames,
        firstFrameMediaTime: firstFrame.mediaTime
      };
    });

    return {
      status: 'PASS',
      videoPath: path.resolve(videoPath),
      ...playback
    };
  } finally {
    await page.close().catch(() => {});
  }
}
