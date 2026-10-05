import path from 'node:path';

export function currentOutputDate(date = new Date()) {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function resolveE2EOutputDate(value = process.env.E2E_OUTPUT_DATE, date = new Date()) {
  const outputDate = String(value ?? '').trim() || currentOutputDate(date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(outputDate)) {
    throw new Error(`E2E_OUTPUT_DATE must use YYYY-MM-DD format. Received: ${outputDate}`);
  }
  const parsedDate = new Date(`${outputDate}T00:00:00.000Z`);
  if (Number.isNaN(parsedDate.valueOf()) || parsedDate.toISOString().slice(0, 10) !== outputDate) {
    throw new Error(`E2E_OUTPUT_DATE must be a valid calendar date. Received: ${outputDate}`);
  }
  return outputDate;
}

export function resolvePlaywrightOutputDirectory(stage, runId, date = new Date()) {
  return path.resolve(
    'output',
    'test_output',
    resolveE2EOutputDate(process.env.E2E_OUTPUT_DATE, date),
    `playwright-${runId}`,
    stage
  );
}

export function resolveTestOutputDirectory(testName, runId, date = new Date()) {
  return path.resolve(
    'output',
    'test_output',
    resolveE2EOutputDate(process.env.E2E_OUTPUT_DATE, date),
    `${testName}-${runId}`
  );
}
