/**
 * Keeps the partner's "current booking" screen honest with the backend. The server can move a booking on without the
 * app tapping anything (it auto-detects arrival at the address; it releases a partner whose GPS went dark; the
 * customer can cancel). Without this the screen keeps showing yesterday's state ("Travelling", "I Have Arrived") for a
 * booking that is no longer theirs or has moved on. Pure rules, unit-tested.
 */

import type { JobStatus } from '../types';

const ORDER: JobStatus[] = ['requested', 'accepted', 'travelling', 'arrived', 'started', 'completed'];

/** Backend booking stage -> the app's job status. null when the stage is not one the app tracks. */
export function backendStatusToJobStatus(raw: unknown): JobStatus | null {
  switch (String(raw ?? '').trim().toUpperCase()) {
    case 'ACCEPTED':
    case 'CONFIRMED':
      return 'accepted';
    case 'ON_THE_WAY':
      return 'travelling';
    case 'ARRIVED':
      return 'arrived';
    case 'IN_PROGRESS':
      return 'started';
    case 'COMPLETED':
      return 'completed';
    case 'CANCELLED':
    case 'EXPIRED':
    case 'REJECTED':
      return 'cancelled';
    default:
      return null;
  }
}

export type ReconcileAction =
  | { kind: 'KEEP' }
  | { kind: 'ADVANCE'; status: JobStatus }
  | { kind: 'CLEAR'; reason: 'NOT_ASSIGNED' | 'COMPLETED' | 'CANCELLED' };

/** Two consecutive "not in my list" answers are needed before a job is treated as taken away (a lone miss is noise). */
export const MISSES_BEFORE_CLEAR = 2;

export interface ReconcileInput {
  localStatus: JobStatus;
  /** The row for this booking in the backend's "my jobs" answer, if there is one. */
  row: { status?: unknown } | undefined;
  /** False when the request itself failed: then nothing is known and nothing is changed. */
  verified: boolean;
  /** Consecutive earlier checks in which this booking was missing from the backend's list. */
  missesSoFar: number;
}

export function reconcileActiveJob(input: ReconcileInput): { action: ReconcileAction; misses: number } {
  // The backend could not be asked: keep everything exactly as it is, and do not count it as a miss.
  if (!input.verified) return { action: { kind: 'KEEP' }, misses: input.missesSoFar };

  if (!input.row) {
    const misses = input.missesSoFar + 1;
    return misses >= MISSES_BEFORE_CLEAR
      ? { action: { kind: 'CLEAR', reason: 'NOT_ASSIGNED' }, misses }
      : { action: { kind: 'KEEP' }, misses };
  }

  const backend = backendStatusToJobStatus(input.row.status);
  if (backend === 'completed') return { action: { kind: 'CLEAR', reason: 'COMPLETED' }, misses: 0 };
  if (backend === 'cancelled') return { action: { kind: 'CLEAR', reason: 'CANCELLED' }, misses: 0 };
  // Only move forward. A backend that is "behind" the screen (for example a start request that has not landed yet)
  // is never used to push the partner backwards.
  if (backend && ORDER.indexOf(backend) > ORDER.indexOf(input.localStatus)) {
    return { action: { kind: 'ADVANCE', status: backend }, misses: 0 };
  }
  return { action: { kind: 'KEEP' }, misses: 0 };
}

export function clearReasonMessage(reason: 'NOT_ASSIGNED' | 'COMPLETED' | 'CANCELLED'): string {
  switch (reason) {
    case 'COMPLETED':
      return 'This booking is completed.';
    case 'CANCELLED':
      return 'The customer cancelled this booking.';
    default:
      return 'This booking is no longer assigned to you. Check New requests for other jobs.';
  }
}
