import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_IGNORE, dedupe, renderReport } from './lib/dedupe';
import { fetchErrorEvents } from './lib/fetch';

const NL = String.fromCharCode(10);

const runtime = globalThis as typeof globalThis & {
  process?: {
    env?: Record<string, string | undefined>;
    exit(code?: number): never;
  };
};

const outDir = runtime.process?.env?.OUT_DIR ?? '.auto-debug';
const maxIssues = Number(runtime.process?.env?.MAX_ISSUES ?? 3);
const maxChars = Number(runtime.process?.env?.MAX_CHARS_PER_ISSUE ?? 6000);
const maxStackLines = Number(runtime.process?.env?.MAX_STACK_LINES ?? 25);
const ignore = runtime.process?.env?.IGNORE_PATTERNS
  ? runtime.process?.env?.IGNORE_PATTERNS.split(',').map((s) => s.trim()).filter(Boolean)
  : DEFAULT_IGNORE;

async function main(): Promise<void> {
  const events = await fetchErrorEvents({
    region: runtime.process?.env?.AWS_REGION ?? 'us-east-1',
    prefix: runtime.process?.env?.LOG_GROUP_PREFIX ?? '/aws/lambda/amplify-',
    nameContains: runtime.process?.env?.LOG_GROUP_CONTAINS ?? 'chatlambda',
    lookbackHours: Number(runtime.process?.env?.LOOKBACK_HOURS ?? 24),
    maxLogGroups: Number(runtime.process?.env?.MAX_LOG_GROUPS ?? 10),
    maxEventsPerGroup: Number(runtime.process?.env?.MAX_EVENTS_PER_GROUP ?? 500),
  });

  const result = dedupe(events, { maxIssues, ignore });

  mkdirSync(join(outDir, 'issues'), { recursive: true });
  const index = result.issues.map((issue) => {
    const file = join(outDir, 'issues', `${issue.fingerprint}.md`);
    writeFileSync(file, renderReport(issue, maxChars, maxStackLines));
    return {
      fingerprint: issue.fingerprint,
      count: issue.count,
      errorType: issue.errorType,
      errorMessage: issue.errorMessage,
      file,
    };
  });
  writeFileSync(join(outDir, 'issues.json'), JSON.stringify(index, null, 2));

  console.log(
    `${events.length} raw event(s), ${result.ignored} ignored -> ${result.uniqueTotal} unique issue(s); keeping ${index.length}`
  );
  console.table(index.map(({ fingerprint, count, errorType, errorMessage }) => ({ fingerprint, count, errorType, errorMessage })));

  // When running in GitHub Actions, expose results to later jobs.
  if (runtime.process?.env?.GITHUB_OUTPUT) {
    appendFileSync(
      runtime.process?.env?.GITHUB_OUTPUT,
      `count=${index.length}${NL}fingerprints=${JSON.stringify(index.map((i) => i.fingerprint))}${NL}`
    );
  }
}

main().catch((err) => {
  console.error(err);
  runtime.process?.exit(1);
});