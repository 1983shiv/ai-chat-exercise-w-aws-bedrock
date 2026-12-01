import { createHash } from 'node:crypto';

export interface RawEvent {
  timestamp: number;
  message: string;
  logGroup: string;
}

export interface ParsedEvent {
  requestId?: string;
  errorType: string;
  errorMessage: string;
  stack: string[];
}

export interface Issue {
  fingerprint: string;
  errorType: string;
  errorMessage: string;
  count: number;
  firstSeen: number;
  lastSeen: number;
  logGroup: string;
  requestIds: string[];
  stack: string[];
}

export interface DedupeOptions {
  maxIssues: number;
  ignore: string[];
}

export interface DedupeResult {
  issues: Issue[];
  ignored: number;
  uniqueTotal: number;
}

// Transient or external failures that are not bugs in this repository.
export const DEFAULT_IGNORE = [
  'ThrottlingException',
  'ExpiredTokenException',
  'Task timed out',
  'AbortError',
  'HTTP 429',
];

const TAB = String.fromCharCode(9);
const NL = String.fromCharCode(10);
const FENCE = '`'.repeat(3);

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const ISO_TS = /[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z/g;
const HEX = /[0-9a-f]{8,}/gi;
const NUM = /[0-9]+/g;

export function normalize(text: string): string {
  return text
    .replace(UUID, '<uuid>')
    .replace(ISO_TS, '<ts>')
    .replace(HEX, '<hex>')
    .replace(NUM, '<n>');
}

// Node.js Lambda format: <timestamp> TAB <requestId> TAB ERROR TAB <body>
export function parseEvent(message: string): ParsedEvent {
  const parts = message.split(TAB);
  const levelIndex = parts.findIndex((p) => p.trim() === 'ERROR');
  const body =
    levelIndex >= 0 ? parts.slice(levelIndex + 1).join(TAB).trim() : message.trim();
  const requestId = levelIndex >= 1 ? parts[levelIndex - 1].trim() : undefined;

  const jsonStart = body.indexOf('{');
  if (jsonStart >= 0) {
    try {
      const json = JSON.parse(body.slice(jsonStart)) as {
        errorType?: string;
        errorMessage?: string;
        stack?: string[] | string;
      };
      if (json.errorType || json.errorMessage) {
        return {
          requestId,
          errorType: json.errorType ?? 'Error',
          errorMessage: json.errorMessage ?? '',
          stack: Array.isArray(json.stack) ? json.stack : String(json.stack ?? '').split(NL),
        };
      }
    } catch {
      // Not JSON: fall through to plain-text parsing.
    }
  }

  const lines = body.split(NL);
  const match = lines[0].match(/^([A-Za-z0-9_.]*(?:Error|Exception)): *(.*)$/);
  return {
    requestId,
    errorType: match ? match[1] : 'Error',
    errorMessage: match ? match[2] : lines[0],
    stack: lines,
  };
}

export function topFrame(stack: string[]): string {
  return (
    stack
      .map((line) => line.trim())
      .find(
        (line) => line.startsWith('at ') && !line.includes('node_modules') && !line.includes('node:')
      ) ?? ''
  );
}

export function fingerprintOf(parsed: ParsedEvent): string {
  const key = `${parsed.errorType}|${normalize(parsed.errorMessage)}|${normalize(topFrame(parsed.stack))}`;
  return createHash('sha1').update(key).digest('hex').slice(0, 10);
}

export function dedupe(events: RawEvent[], options: DedupeOptions): DedupeResult {
  const groups = new Map<string, Issue>();
  let ignored = 0;

  for (const event of events) {
    if (options.ignore.some((pattern) => event.message.includes(pattern))) {
      ignored += 1;
      continue;
    }

    const parsed = parseEvent(event.message);
    const fingerprint = fingerprintOf(parsed);
    const existing = groups.get(fingerprint);

    if (!existing) {
      groups.set(fingerprint, {
        fingerprint,
        errorType: parsed.errorType,
        errorMessage: parsed.errorMessage,
        count: 1,
        firstSeen: event.timestamp,
        lastSeen: event.timestamp,
        logGroup: event.logGroup,
        requestIds: parsed.requestId ? [parsed.requestId] : [],
        stack: parsed.stack,
      });
      continue;
    }

    existing.count += 1;
    existing.firstSeen = Math.min(existing.firstSeen, event.timestamp);
    existing.lastSeen = Math.max(existing.lastSeen, event.timestamp);
    if (parsed.requestId && existing.requestIds.length < 3) {
      existing.requestIds.push(parsed.requestId);
    }
  }

  const sorted = [...groups.values()].sort((a, b) => b.count - a.count);
  return {
    issues: sorted.slice(0, options.maxIssues),
    ignored,
    uniqueTotal: sorted.length,
  };
}

export function renderReport(issue: Issue, maxChars: number, maxStackLines: number): string {
  const report = [
    `# Production error ${issue.fingerprint}`,
    '',
    `- Error type: ${issue.errorType}`,
    `- Message: ${issue.errorMessage}`,
    `- Occurrences in window: ${issue.count}`,
    `- First seen: ${new Date(issue.firstSeen).toISOString()}`,
    `- Last seen: ${new Date(issue.lastSeen).toISOString()}`,
    `- Log group: ${issue.logGroup}`,
    `- Sample request IDs: ${issue.requestIds.join(', ') || 'n/a'}`,
    '',
    '## Stack trace (truncated)',
    '',
    FENCE + 'text',
    ...issue.stack.slice(0, maxStackLines),
    FENCE,
    '',
  ].join(NL);

  return report.length > maxChars ? report.slice(0, maxChars) + NL + '[truncated]' + NL : report;
}