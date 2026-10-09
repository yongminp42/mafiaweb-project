import { expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { loadDesignReferences, compareDesignMeasurements } from '../../scripts/qa/ui-design-reference.mjs';

const paletteCache = new WeakMap();
export async function readReviewedDesignColors(page, id = 'waiting-desktop') {
  let cache = paletteCache.get(page);
  if (!cache) { cache = new Map(); paletteCache.set(page, cache); }
  if (cache.has(id)) return cache.get(id);
  const { references } = await loadDesignReferences();
  const reference = references.find(item => item.id === id);
  if (!reference) throw new Error(`BLOCKED: No reviewed design mapping for ${id}.`);
  const colors = await decodeDesignColors(page, reference);
  const palette = { colors, tolerance: reference.colorTolerance };
  cache.set(id, palette);
  return palette;
}

async function decodeDesignColors(page, reference) {
  return page.evaluate(async ({ dataUrl, samples }) => {
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    return Object.fromEntries(Object.entries(samples).map(([name, point]) =>
      [name, point ? Array.from(context.getImageData(...point, 1, 1).data).slice(0, 3) : null]
    ));
  }, { dataUrl: reference.dataUrl, samples: reference.samples });
}

// Compare reviewed static design landmarks, never dynamic game text or timers.
export async function captureDesignComparison(page, id, artifactDirectory) {
  let loaded;
  try {
    loaded = await loadDesignReferences();
  } catch (error) {
    await writeFile(path.join(artifactDirectory, 'ui-design-comparison.json'),
      `${JSON.stringify({ status: 'BLOCKED', reason: error.message, liveComparison: 'NOT RUN' }, null, 2)}\n`, { flag: 'wx' });
    throw error;
  }
  const { contract, inventory, references } = loaded;
  const reference = references.find(item => item.id === id);
  if (!reference) throw new Error(`BLOCKED: No reviewed design mapping for ${id}.`);
  await page.evaluate(() => document.fonts.ready);
  const expected = await decodeDesignColors(page, reference);
  const actual = await page.evaluate(() => {
    const rgb = color => color.match(/[\d.]+/g).slice(0, 3).map(Number);
    const background = element => {
      for (let current = element; current; current = current.parentElement) {
        const color = getComputedStyle(current).backgroundColor;
        if (color !== 'transparent' && color !== 'rgba(0, 0, 0, 0)') return rgb(color);
      }
      return [255, 255, 255];
    };
    const left = document.querySelector('.room-left-column').getBoundingClientRect();
    const right = document.querySelector('.room-chat-column').getBoundingClientRect();
    const ready = document.querySelector('#memberGrid .member.participant-ready:not(.participant-dead)');
    return { pageBackground: background(document.body), participantSurface: background(document.querySelector('.participant-panel')),
      chatSurface: background(document.querySelector('.chat-panel')), readyCard: ready ? background(ready) : null,
      leftShare: left.width / (left.width + right.width), viewport: { width: innerWidth, height: innerHeight },
      phase: document.querySelector('#roomStatus')?.textContent?.trim(), night: document.body.classList.contains('night-phase') };
  });
  if (actual.viewport.width < 992 || actual.night) {
    throw new Error('BLOCKED: A desktop day reference cannot validate a mobile or night page.');
  }
  const screenshotPath = path.join(artifactDirectory, `design-${id}-actual.png`);
  await page.screenshot({ path: screenshotPath, fullPage: true });
  const comparison = compareDesignMeasurements(reference, expected, actual);
  const { dataUrl, ...reviewedReference } = reference;
  const report = { ...comparison, reference: reviewedReference, inventory, actual, expected, screenshotPath,
    comparisonScope: contract.comparisonScope, excludedDynamicContent: contract.excludedDynamicContent,
    unreviewedScopes: contract.unmappedScopes.map(scope => ({ scope, status: 'NOT RUN', reason: '일치하는 이미지/PDF 매핑이 없어 기존 기능 검증과 구분합니다.' })) };
  const reportPath = path.join(artifactDirectory, `design-${id}-comparison.json`);
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  return { ...report, reportPath };
}

export async function assertDesignComparisons(comparisons, artifactDirectory) {
  const failures = comparisons.flatMap(comparison => comparison.checks
    .filter(check => check.status === 'FAIL').map(check => ({ reference: comparison.reference.path, ...check })));
  const status = failures.length ? 'FAIL' : 'PASS';
  await writeFile(path.join(artifactDirectory, 'ui-design-comparison.json'), `${JSON.stringify({ status, comparisons, failures }, null, 2)}\n`, { flag: 'wx' });
  const rows = failures.map(check => `| ${check.reference} | ${check.name} | ${JSON.stringify(check.expected)} | ${JSON.stringify(check.actual)} | ${check.tolerance} |`).join('\n');
  await writeFile(path.join(artifactDirectory, 'UI_DESIGN_REPORT.md'),
    `# UI 디자인 비교\n\n- 결과: ${status}\n- 실제 서버 화면과 design/ 이미지의 검토된 색상·영역 비율을 비교했습니다. 전체 픽셀 일치나 모든 화면 통과를 의미하지 않습니다.\n- 동적 제목·닉네임·채팅·역할·시간은 비교 대상에서 제외합니다.\n- 밤·모바일·다른 페이지 참조 매핑은 NOT RUN입니다. 기존 기능·접근성 검증은 유지합니다.\n\n| 참조 | 차이 항목 | 기대 | 실제 | 허용 차이 |\n|---|---|---|---|---|\n${rows}\n\n${comparisons.map(item => `- 참조: ${item.reference.path}; 실제 이미지: ${item.screenshotPath}; 상세 JSON: ${item.reportPath}`).join('\n')}\n`, { flag: 'wx' });
  expect(failures, 'UI differs from reviewed design/ references; see UI_DESIGN_REPORT.md. Do not auto-approve the current page as the baseline.').toEqual([]);
}
