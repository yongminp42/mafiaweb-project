import path from 'node:path';

export function currentOutputDate(date = new Date()) {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function resolveTestOutputDirectory(testName, runId, date = new Date()) {
  const outputDate = process.env.E2E_OUTPUT_DATE?.trim() || currentOutputDate(date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(outputDate)) {
    throw new Error(`E2E_OUTPUT_DATE must use YYYY-MM-DD format. Received: ${outputDate}`);
  }

  return path.resolve(
    'output',
    'test_output',
    outputDate,
    `${testName}-${runId}`
  );
}
