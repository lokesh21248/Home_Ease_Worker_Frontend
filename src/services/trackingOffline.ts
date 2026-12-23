import { isFreshDeviceFix, type PendingFix } from './trackingPolicy';

export interface TripScope { bookingId: string; userId: string; assignmentVersion?: string }
type SecureStorage = Pick<typeof import('expo-secure-store'), 'getItemAsync' | 'setItemAsync' | 'deleteItemAsync'>;
type Entry = TripScope & { fix: PendingFix };
const KEY = 'homeease.pendingTravelFix.v1';

function isEntry(value: Entry | null): value is Entry {
  if (!value?.bookingId || !value.userId || !value.fix) return false;
  const f = value.fix;
  const seqOk = f.clientSequence === undefined ||
    (typeof f.clientSequence === 'number' && Number.isSafeInteger(f.clientSequence) && f.clientSequence > 0);
  return seqOk && Number.isFinite(f.timestamp) && Number.isFinite(f.latitude) && Math.abs(f.latitude) <= 90 &&
    Number.isFinite(f.longitude) && Math.abs(f.longitude) <= 180 &&
    [f.heading, f.speed, f.accuracy].every((v) => v === null || (Number.isFinite(v) && v >= 0));
}

function sameTrip(entry: Entry, scope: TripScope): boolean {
  if (entry.bookingId !== scope.bookingId || entry.userId !== scope.userId) return false;
  if (scope.assignmentVersion && entry.assignmentVersion && entry.assignmentVersion !== scope.assignmentVersion) {
    return false;
  }
  return true;
}

/** One encrypted pending point. Serialize acknowledgements, offers and logout in this JS runtime. */
export class PendingTravelFix {
  private tail: Promise<void> = Promise.resolve();
  constructor(private readonly storage: () => Promise<SecureStorage>) {}

  private run<T>(fn: (s: SecureStorage) => Promise<T>, fallback: T): Promise<T> {
    const work = this.tail.then(() => this.storage()).then(fn).catch(() => fallback);
    this.tail = work.then(() => undefined);
    return work;
  }

  private async read(s: SecureStorage): Promise<Entry | null> {
    const raw = await s.getItemAsync(KEY);
    if (!raw) return null;
    try {
      const entry = JSON.parse(raw);
      if (isEntry(entry)) return entry;
    } catch { /* purge malformed data */ }
    await s.deleteItemAsync(KEY);
    return null;
  }

  save(scope: TripScope, fix: PendingFix): Promise<boolean> {
    return this.run(async (s) => {
      const entry = { ...scope, fix };
      if (!isEntry(entry) || !isFreshDeviceFix(fix.timestamp, null, Date.now())) return false;
      const old = await this.read(s);
      if (old && sameTrip(old, scope) && isFreshDeviceFix(old.fix.timestamp, null, Date.now()) &&
          old.fix.timestamp >= fix.timestamp) return true;
      await s.setItemAsync(KEY, JSON.stringify(entry));
      return true;
    }, false);
  }

  restore(scope: TripScope): Promise<PendingFix | null> {
    return this.run(async (s) => {
      const entry = await this.read(s);
      if (!entry) return null;
      if (!sameTrip(entry, scope) || !isFreshDeviceFix(entry.fix.timestamp, null, Date.now())) {
        await s.deleteItemAsync(KEY);
        return null;
      }
      return entry.fix;
    }, null);
  }

  acknowledge(scope: TripScope, timestamp: number): Promise<void> {
    return this.run(async (s) => {
      const entry = await this.read(s);
      if (entry && sameTrip(entry, scope) && entry.fix.timestamp <= timestamp) await s.deleteItemAsync(KEY);
    }, undefined);
  }

  clear(): Promise<void> {
    return this.run((s) => s.deleteItemAsync(KEY), undefined);
  }
}

// Load native storage only when needed. If it is unavailable, keep using the in-memory retry buffer.
export const pendingTravelFix = new PendingTravelFix(() => import('expo-secure-store'));
