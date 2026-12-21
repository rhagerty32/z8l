/**
 * Whether a schedule-ingest failure may have recorded the schedule anyway.
 * Kept in its own module so it can be tested without the Electron imports
 * scheduleMail.ts pulls in.
 */
export type ScheduleIngestOutcome = { ok: boolean; status?: number };

/**
 * True when an ingest failure does not prove the worker rejected the
 * schedule: a timeout, a dropped connection, or a 5xx may arrive after the
 * record was written. Ambiguous failures are retried once with the same
 * idempotency key (the worker replays the existing record) and the Gmail
 * draft is kept, because the record may reference it. A definitive 4xx
 * means no record exists and the orphan draft can be deleted.
 */
export function scheduleIngestAmbiguous(result: ScheduleIngestOutcome): boolean {
  if (result.ok) return false;
  if (result.status === undefined) return true;
  return result.status === 408 || result.status === 429 || result.status >= 500;
}
