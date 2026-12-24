/**
 * trackingPolicy.ts - pure, dependency-free rules for the partner's live GPS upload loop.
 *
 * Kept free of React Native / Expo imports so it is unit-tested with plain Node
 * (tests/tracking-policy.test.cjs) and behaves identically in the foreground watcher and the
 * background task.
 */

export type UploadOutcome =
  | 'OK'
  /** network failure / 5xx / 429: keep the newest fix and retry with backoff */
  | 'RETRY'
  /** 401: the signed session is gone; stop uploading and ask the partner to sign in again */
  | 'AUTH_REQUIRED'
  /** 403 / 409 / 410: not (or no longer) the assigned partner, or tracking ended (arrived/cancelled) */
  | 'STOP_TRACKING'
  /** 400 / 422: this particular fix was rejected (bad accuracy, stale timestamp...); drop it, keep tracking */
  | 'DROP_FRAME';

/** Maps an HTTP status (null = no response, i.e. network error) to what the upload loop must do. */
export function classifyUploadResponse(status: number | null | undefined): UploadOutcome {
  if (status === null || status === undefined || status === 0) return 'RETRY';
  if (status >= 200 && status < 300) return 'OK';
  if (status === 401) return 'AUTH_REQUIRED';
  if (status === 403 || status === 409 || status === 410) return 'STOP_TRACKING';
  if (status === 400 || status === 422) return 'DROP_FRAME';
  if (status === 429 || status >= 500) return 'RETRY';
  return 'DROP_FRAME';
}

/** Interpret both the core response and the GPS service's persisted snapshot.
 * A duplicate is one rejected point. Other conflicts can terminate the assignment.
 */
export function classifyGpsReceipt(
  http: number | null,
  body: unknown,
  bookingId: string,
  fix: Pick<PendingFix, 'timestamp' | 'clientSequence'>,
  strict: boolean,
): UploadOutcome {
  const response = body && typeof body === 'object' ? body as Record<string, unknown> : {};
  const status = response.status;
  if (http === 409 && (status === 'DUPLICATE_REJECTED' || response.code === 'DUPLICATE_REJECTED')) {
    return 'DROP_FRAME';
  }
  const result = classifyUploadResponse(http);
  if (result !== 'OK') return result;
  if (status === 'DUPLICATE_REJECTED' || status === 'TELEPORT_REJECTED' || status === 'INVALID_ACCURACY') {
    return 'DROP_FRAME';
  }
  if (status === 'ARRIVED' || status === 'CANCELLED' || status === 'STOPPED' || status === 'COMPLETED') {
    return 'STOP_TRACKING';
  }
  if (response.success === false || response.trackingActive === false || status === 'ERROR') return 'RETRY';
  if (!strict) return 'OK';
  const validSequence = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n > 0;
  if (response.success === true && response.trackingActive === true && validSequence(response.sequenceNumber)) {
    return 'OK';
  }
  if (status !== 'SUCCESS' || !response.data || typeof response.data !== 'object') return 'RETRY';
  const saved = response.data as Record<string, unknown>;
  if (saved.bookingId !== bookingId || saved.trackingActive === false || !validSequence(saved.sequenceNumber)) {
    return 'RETRY';
  }
  if (saved.timestamp !== fix.timestamp ||
      (saved.clientSequence != null && saved.clientSequence !== fix.clientSequence)) return 'DROP_FRAME';
  return 'OK';
}

/** Exponential backoff: 2 s, 4 s, 8 s, 16 s, then 30 s ceiling. Deterministic (no jitter) for testability. */
export function nextBackoffMs(attempt: number): number {
  const n = Math.max(0, Math.floor(attempt));
  return Math.min(30_000, 2_000 * 2 ** n);
}

/**
 * Bounded jittered retry delay respecting server Retry-After (seconds) on HTTP 429/503 responses.
 * Ceiling matches backend RetryBackoffPolicy (30 s). Never logs secrets or coordinates.
 */
export function parseRetryAfterMs(
  retryAfterHeader?: string | number | null,
  attempt: number = 0,
  random: () => number = Math.random,
): number {
  const base = nextBackoffMs(attempt);
  let serverHintMs = 0;
  if (typeof retryAfterHeader === 'number' && Number.isFinite(retryAfterHeader) && retryAfterHeader > 0) {
    serverHintMs = retryAfterHeader * 1_000;
  } else if (typeof retryAfterHeader === 'string' && retryAfterHeader.trim()) {
    const asSeconds = Number(retryAfterHeader.trim());
    if (Number.isFinite(asSeconds) && asSeconds > 0) {
      serverHintMs = asSeconds * 1_000;
    } else {
      const asDate = Date.parse(retryAfterHeader.trim());
      if (Number.isFinite(asDate)) serverHintMs = Math.max(0, asDate - Date.now());
    }
  }
  const target = Math.max(base, Math.min(30_000, serverHintMs));
  const jitter = Math.round(target * 0.2 * (Math.max(0, Math.min(1, random())) * 2 - 1));
  return Math.max(1_000, Math.min(30_000, target + jitter));
}

/** Clamp backend upload cadence hint to the documented 3 s - 5 s range. */
export function clampRecommendedUploadInterval(hintMs: unknown, fallbackMs: number): number {
  if (typeof hintMs === 'number' && Number.isFinite(hintMs) && hintMs >= 1_000) {
    return Math.max(NEAR_DESTINATION_INTERVAL_MS, Math.min(TRAVEL_UPLOAD_INTERVAL_MS, Math.round(hintMs)));
  }
  return fallbackMs;
}

/**
 * Upload interval while travelling: every 5 s, moving or waiting (a partner held at a signal must stay live on the
 * customer's map), tightening to 3 s within 300 m of the customer so the arrival check has fresh fixes.
 */
export function uploadIntervalMs(distanceToDestinationM?: number | null): number {
  if (typeof distanceToDestinationM === 'number' && Number.isFinite(distanceToDestinationM) && distanceToDestinationM <= 300) {
    return NEAR_DESTINATION_INTERVAL_MS;
  }
  return TRAVEL_UPLOAD_INTERVAL_MS;
}

export const TRAVEL_UPLOAD_INTERVAL_MS = 5_000;
export const NEAR_DESTINATION_INTERVAL_MS = 3_000;
/** The OS delivers fixes slightly early or late; without slack a 5 s cadence silently becomes 6 s or more. */
const UPLOAD_JITTER_MS = 400;

export type UploadCause =
  | 'OK'
  | 'NETWORK'
  | 'AUTH'
  | 'NOT_ASSIGNED'
  | 'ROUTE_OR_BOOKING_NOT_FOUND'
  | 'LIFECYCLE'
  | 'FIX_REJECTED'
  | 'RATE_LIMITED'
  | 'SERVER'
  | 'UNEXPECTED';

/**
 * Names the cause of an upload result and the sentence to show the partner. Only the HTTP status and the server's
 * validation text are used: never the token or the coordinates, so the result is safe to log.
 */
export function describeUpload(
  status: number | null | undefined,
  serverError?: string | null,
): { cause: UploadCause; message: string } {
  if (!status) return { cause: 'NETWORK', message: 'No connection to the tracking server. Retrying...' };
  if (status >= 200 && status < 300) return { cause: 'OK', message: '' };
  if (status === 401) return { cause: 'AUTH', message: 'Your session has expired. Sign in again to keep sharing your location.' };
  if (status === 403) {
    return { cause: 'NOT_ASSIGNED', message: 'The server says this booking is not assigned to you, so location sharing stopped.' };
  }
  if (status === 404) {
    return { cause: 'ROUTE_OR_BOOKING_NOT_FOUND', message: 'The tracking server could not find this booking. The customer cannot see you.' };
  }
  if (status === 409 || status === 410) {
    return { cause: 'LIFECYCLE', message: 'Tracking has ended for this booking (arrived, cancelled or completed).' };
  }
  if (status === 400 || status === 422) {
    return {
      cause: 'FIX_REJECTED',
      message: /accuracy/i.test(serverError || '')
        ? 'Weak GPS signal: the customer is not receiving your location. Move to open sky.'
        : 'The server is rejecting your location. The customer cannot see you.',
    };
  }
  if (status === 429) return { cause: 'RATE_LIMITED', message: 'Sending too often. Retrying...' };
  if (status >= 500) return { cause: 'SERVER', message: 'Tracking server error. Retrying...' };
  return { cause: 'UNEXPECTED', message: `Location upload failed (HTTP ${status}).` };
}

/** Smallest heading change, in degrees, between two compass bearings. */
export function headingDelta(a: number | null | undefined, b: number | null | undefined): number {
  if (typeof a !== 'number' || typeof b !== 'number' || !Number.isFinite(a) || !Number.isFinite(b)) return 0;
  const d = Math.abs((((b - a) % 360) + 540) % 360 - 180);
  return d;
}

/**
 * Whether a new fix should be uploaded now. A big move (>= 50 m) or a turn (>= 30 deg) is sent early (but never
 * more often than every 1.5 s) so the customer's marker and the route follow corners promptly.
 */
export function shouldUpload(args: {
  nowMs: number;
  lastSentAtMs: number | null;
  intervalMs: number;
  movedMeters: number;
  headingChangeDeg: number;
}): boolean {
  const { nowMs, lastSentAtMs, intervalMs, movedMeters, headingChangeDeg } = args;
  if (lastSentAtMs === null) return true;
  const elapsed = nowMs - lastSentAtMs;
  if (elapsed >= intervalMs - UPLOAD_JITTER_MS) return true;
  if (elapsed >= 1_500 && (movedMeters >= 50 || headingChangeDeg >= 30)) return true;
  return false;
}

export interface PendingFix {
  latitude: number;
  longitude: number;
  heading: number | null;
  speed: number | null;
  accuracy: number | null;
  timestamp: number;
  clientSequence?: number;
}

/** Validation thresholds matching backend GpsFixValidator. */
export const MAX_ACCURACY_METERS = 50;
export const MAX_SPEED_MPS = 70;
export const TELEPORT_MIN_DISTANCE_M = 300;
export const TELEPORT_SPEED_MPS = 55;
/** Fast watchdog threshold for missing initial or stalled fixes (~8-10 s recovery target). */
export const MISSING_FIX_RECOVERY_MS = 10_000;

export type GpsValidationReason =
  | 'INVALID_COORDINATES'
  | 'ACCURACY_TOO_LOW'
  | 'INVALID_SPEED'
  | 'INVALID_TIMESTAMP'
  | 'DUPLICATE_OR_OUT_OF_ORDER'
  | 'IMPOSSIBLE_MOVEMENT';

export function validateDeviceGpsFix(
  fix: PendingFix,
  previous: Pick<PendingFix, 'latitude' | 'longitude' | 'timestamp'> | null,
  now: number,
): { valid: true } | { valid: false; reason: GpsValidationReason } {
  if (
    !fix ||
    !Number.isFinite(fix.latitude) ||
    !Number.isFinite(fix.longitude) ||
    Math.abs(fix.latitude) > 90 ||
    Math.abs(fix.longitude) > 180 ||
    (fix.latitude === 0 && fix.longitude === 0)
  ) {
    return { valid: false, reason: 'INVALID_COORDINATES' };
  }
  if (!isFreshDeviceFix(fix.timestamp, previous?.timestamp ?? null, now)) {
    return {
      valid: false,
      reason: previous && Number.isFinite(fix.timestamp) && fix.timestamp <= previous.timestamp
        ? 'DUPLICATE_OR_OUT_OF_ORDER'
        : 'INVALID_TIMESTAMP',
    };
  }
  if (fix.accuracy !== null && (!Number.isFinite(fix.accuracy) || fix.accuracy < 0 || fix.accuracy > MAX_ACCURACY_METERS)) {
    return { valid: false, reason: 'ACCURACY_TOO_LOW' };
  }
  if (fix.speed !== null && (!Number.isFinite(fix.speed) || fix.speed < 0 || fix.speed > MAX_SPEED_MPS)) {
    return { valid: false, reason: 'INVALID_SPEED' };
  }
  if (previous) {
    const dtSec = (fix.timestamp - previous.timestamp) / 1_000;
    const distM = distanceMeters(previous.latitude, previous.longitude, fix.latitude, fix.longitude);
    if (dtSec > 0 && distM > TELEPORT_MIN_DISTANCE_M && distM / dtSec > TELEPORT_SPEED_MPS) {
      return { valid: false, reason: 'IMPOSSIBLE_MOVEMENT' };
    }
  }
  return { valid: true };
}

/** The server rejects fixes older than 120 s; anything older than this is never worth re-sending. */
export const MAX_RESEND_AGE_MS = 110_000;

/**
 * Offline buffer for the upload loop. Only the NEWEST unsent fix is kept: the customer needs the current position,
 * not a replay of where the partner was, and older fixes would be rejected as out-of-order anyway.
 */
export class LatestFixBuffer {
  private fix: PendingFix | null = null;

  offer(fix: PendingFix): void {
    if (!this.fix || fix.timestamp > this.fix.timestamp) this.fix = fix;
  }

  /** The pending fix if it is still young enough to be accepted by the server; otherwise discards it. */
  take(nowMs: number): PendingFix | null {
    const f = this.fix;
    this.fix = null;
    if (!f || nowMs - f.timestamp > MAX_RESEND_AGE_MS) return null;
    return f;
  }

  peek(): PendingFix | null {
    return this.fix;
  }

  clear(): void {
    this.fix = null;
  }
}

/** Haversine distance in metres. */
export function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6_371_008.8;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Decodes a Google encoded polyline (precision 1e5) into GeoJSON order [lng, lat] pairs, the format
 * PartnerGoogleMapView expects. Throws on malformed input rather than drawing a partial line.
 */
export function decodePolyline(encoded: string): [number, number][] {
  const out: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  const next = (): number => {
    let result = 0;
    let shift = 0;
    let b: number;
    do {
      if (index >= encoded.length) throw new Error('Malformed polyline');
      b = encoded.charCodeAt(index++) - 63;
      if (b < 0 || b > 63) throw new Error('Malformed polyline');
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < encoded.length) {
    lat += next();
    lng += next();
    out.push([lng / 1e5, lat / 1e5]);
  }
  return out;
}

/** Shortest distance in metres from a point to a polyline given as [lng, lat] pairs (local planar approximation). */
export function distanceToRouteMeters(point: { latitude: number; longitude: number }, route: [number, number][]): number {
  if (route.length === 0) return Number.POSITIVE_INFINITY;
  if (route.length === 1) return distanceMeters(point.latitude, point.longitude, route[0][1], route[0][0]);
  const mPerDegLat = 111_195;
  const mPerDegLng = 111_195 * Math.cos((point.latitude * Math.PI) / 180);
  const px = 0;
  const py = 0;
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < route.length - 1; i++) {
    const ax = (route[i][0] - point.longitude) * mPerDegLng;
    const ay = (route[i][1] - point.latitude) * mPerDegLat;
    const bx = (route[i + 1][0] - point.longitude) * mPerDegLng;
    const by = (route[i + 1][1] - point.latitude) * mPerDegLat;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
    const cx = ax + t * dx;
    const cy = ay + t * dy;
    best = Math.min(best, Math.hypot(cx - px, cy - py));
  }
  return best;
}

/** Ionicons glyph for a Google Routes manoeuvre code. Unknown codes get a neutral arrow, never a wrong turn. */
export function maneuverIcon(maneuver: string | null | undefined): string {
  const m = (maneuver || '').toUpperCase();
  if (m.includes('UTURN') || m.startsWith('ROUNDABOUT')) return 'refresh';
  if (m.includes('LEFT')) return 'arrow-back';
  if (m.includes('RIGHT')) return 'arrow-forward';
  if (m === 'DEPART') return 'navigate';
  return 'arrow-up';
}

/**
 * Index of the provider step the partner is currently on: the first step whose end point is still ahead.
 * Used to show the real next instruction from the Routes API (never a made-up one).
 */
export function currentStepIndex(
  steps: { endLat: number; endLng: number }[],
  position: { latitude: number; longitude: number },
  passedThresholdMeters = 25,
): number {
  if (!steps.length) return -1;
  let best = 0;
  let bestDist = Number.POSITIVE_INFINITY;
  steps.forEach((s, i) => {
    const d = distanceMeters(position.latitude, position.longitude, s.endLat, s.endLng);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  });
  // standing on the end point of a step means that step is done: show the next one
  if (bestDist <= passedThresholdMeters && best < steps.length - 1) return best + 1;
  return best;
}

/** Only genuine, ordered device fixes can refresh the live stream. No synthetic timestamps. */
export function isFreshDeviceFix(timestamp: number, lastAccepted: number | null, now: number): boolean {
  return Number.isFinite(timestamp) && timestamp > 0 && timestamp <= now + 5_000 &&
    now - timestamp <= 30_000 && (lastAccepted === null || timestamp > lastAccepted);
}

/** Missing first fix and a stalled stream both need recovery. A network retry has its own status. */
export function missingDeviceFix(
  now: number,
  startedAt: number | null,
  lastFix: number | null,
  thresholdMs: number = 30_000,
): boolean {
  const anchor = lastFix ?? startedAt;
  return anchor !== null && now - anchor >= thresholdMs;
}
