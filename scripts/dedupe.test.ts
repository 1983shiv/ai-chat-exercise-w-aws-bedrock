import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_IGNORE, dedupe, parseEvent, renderReport, type RawEvent } from './lib/dedupe';

const TAB = String.fromCharCode(9);
const GROUP = '/aws/lambda/amplify-demo-sandbox-chat';

function lambdaError(
  requestId: string,
  timestamp: string,
  errorType: string,
  errorMessage: string,
  frame: string
): string {
  const body = JSON.stringify({
    errorType,
    errorMessage,
    stack: [`${errorType}: ${errorMessage}`, `    at ${frame}`],
  });
  return [timestamp, requestId, 'ERROR', 'Invoke Error ', body].join(TAB);
}

const typeError = (id: string, ts: string, line: number): RawEvent => ({
  timestamp: Date.parse(ts),
  logGroup: GROUP,
  message: lambdaError(
    id,
    ts,
    'TypeError',
    "Cannot read properties of undefined (reading 'trim')",
    `handler (file:///var/task/index.mjs:${line}:35)`
  ),
});

const events: RawEvent[] = [
  typeError('11111111-aaaa-bbbb-cccc-000000000001', '2026-11-26T10:00:00.000Z', 120),
  typeError('22222222-aaaa-bbbb-cccc-000000000002', '2026-11-26T11:30:00.000Z', 120),
  typeError('33333333-aaaa-bbbb-cccc-000000000003', '2026-11-26T12:45:00.000Z', 118),
  {
    timestamp: Date.parse('2026-11-26T12:50:00.000Z'),
    logGroup: GROUP,
    message: lambdaError('44444444-aaaa-bbbb-cccc-000000000004', '2026-11-26T12:50:00.000Z', 'ValidationException', 'Malformed input request', 'complete (file:///var/task/index.mjs:77:11)'),
  },
  {
    timestamp: Date.parse('2026-11-26T12:55:00.000Z'),
    logGroup: GROUP,
    message: lambdaError('55555555-aaaa-bbbb-cccc-000000000005', '2026-11-26T12:55:00.000Z', 'ThrottlingException', 'Too many requests', 'complete (file:///var/task/index.mjs:77:11)'),
  },
];

describe('dedupe', () => {
  it('groups identical errors even when ids, times and line numbers differ', () => {
    const result = dedupe(events, { maxIssues: 5, ignore: DEFAULT_IGNORE });
    assert.equal(result.issues.length, 2);
    assert.equal(result.issues[0].errorType, 'TypeError');
    assert.equal(result.issues[0].count, 3);
    assert.equal(result.issues[0].requestIds.length, 3);
  });

  it('drops ignored (transient) errors', () => {
    const result = dedupe(events, { maxIssues: 5, ignore: DEFAULT_IGNORE });
    assert.equal(result.ignored, 1);
    assert.ok(result.issues.every((i) => i.errorType !== 'ThrottlingException'));
  });

  it('keeps only the top N issues but reports the true unique total', () => {
    const result = dedupe(events, { maxIssues: 1, ignore: DEFAULT_IGNORE });
    assert.equal(result.issues.length, 1);
    assert.equal(result.uniqueTotal, 2);
  });

  it('parses plain-text errors', () => {
    const parsed = parseEvent(['2026-11-26T10:00:00.000Z', 'req-1', 'ERROR', 'ValidationException: bad input'].join(TAB));
    assert.equal(parsed.errorType, 'ValidationException');
    assert.equal(parsed.errorMessage, 'bad input');
    assert.equal(parsed.requestId, 'req-1');
  });

  it('truncates oversized reports', () => {
    const issue = dedupe(events, { maxIssues: 1, ignore: DEFAULT_IGNORE }).issues[0];
    const report = renderReport(issue, 200, 25);
    assert.ok(report.includes('[truncated]'));
    assert.ok(report.length < 260);
  });
});