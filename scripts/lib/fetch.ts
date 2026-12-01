import {
  CloudWatchLogsClient,
  paginateDescribeLogGroups,
  paginateFilterLogEvents,
} from '@aws-sdk/client-cloudwatch-logs';
import type { RawEvent } from './dedupe';

export interface FetchOptions {
  region: string;
  prefix: string;
  nameContains: string;
  lookbackHours: number;
  maxLogGroups: number;
  maxEventsPerGroup: number;
}

export async function fetchErrorEvents(options: FetchOptions): Promise<RawEvent[]> {
  const client = new CloudWatchLogsClient({ region: options.region });

  const groups: string[] = [];
  for await (const page of paginateDescribeLogGroups(
    { client },
    { logGroupNamePrefix: options.prefix }
  )) {
    for (const group of page.logGroups ?? []) {
      if (group.logGroupName && group.logGroupName.includes(options.nameContains)) {
        groups.push(group.logGroupName);
      }
    }
  }

  const startTime = Date.now() - options.lookbackHours * 3600 * 1000;
  const events: RawEvent[] = [];

  for (const logGroup of groups.slice(0, options.maxLogGroups)) {
    let count = 0;
    for await (const page of paginateFilterLogEvents(
      { client },
      { logGroupName: logGroup, startTime, filterPattern: 'ERROR' }
    )) {
      for (const event of page.events ?? []) {
        if (event.message === undefined || event.timestamp === undefined) continue;
        events.push({ timestamp: event.timestamp, message: event.message, logGroup });
        count += 1;
        if (count >= options.maxEventsPerGroup) break;
      }
      if (count >= options.maxEventsPerGroup) break;
    }
    console.error(`Queried ${logGroup}: ${count} ERROR event(s)`);
  }

  return events;
}