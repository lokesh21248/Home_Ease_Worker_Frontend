/**
 * The partner's availability, as told by the BACKEND. The app never decides "Online" from a cached flag or a toggle
 * it flipped itself: it shows exactly what GET /workers/eligibility says, and when the backend refuses a request to
 * go online it shows the exact missing requirement. Pure functions only (no React / native imports) so they are
 * unit-tested without a device.
 */

export type EligibilityState = 'OFFLINE' | 'INELIGIBLE' | 'ONLINE_NOT_READY' | 'ONLINE_READY';

export interface MissingRequirement {
  /** KYC_NOT_VERIFIED | ACCOUNT_BLOCKED | NO_SERVICES | NO_WORKING_PINCODES | LOCATION_REQUIRED */
  code: string;
  message: string;
}

export interface WorkerEligibility {
  state: EligibilityState;
  online: boolean;
  eligible: boolean;
  readyForBookings: boolean;
  missingRequirements: MissingRequirement[];
  presence?: { checked: boolean; alive?: boolean; ttlSeconds?: number };
}

const STATES: EligibilityState[] = ['OFFLINE', 'INELIGIBLE', 'ONLINE_NOT_READY', 'ONLINE_READY'];

function parseMissing(raw: unknown): MissingRequirement[] {
  if (!Array.isArray(raw)) return [];
  const out: MissingRequirement[] = [];
  for (const item of raw) {
    if (item && typeof item === 'object' && typeof (item as any).code === 'string') {
      out.push({
        code: (item as any).code,
        message: typeof (item as any).message === 'string' && (item as any).message.trim()
          ? (item as any).message
          : 'Complete your partner setup.',
      });
    }
  }
  return out;
}

/** Strict parse of a backend answer. Anything that is not a well-formed verdict is null (= "unknown"), never "online". */
export function parseEligibility(raw: unknown): WorkerEligibility | null {
  const body: any = raw && typeof raw === 'object' && 'data' in (raw as any) && (raw as any).data ? (raw as any).data : raw;
  if (!body || typeof body !== 'object') return null;
  if (!STATES.includes(body.state)) return null;
  if (typeof body.online !== 'boolean' || typeof body.eligible !== 'boolean') return null;
  const missing = parseMissing(body.missingRequirements);
  // A verdict that says "ready" while listing something missing is self-contradictory: do not trust it.
  if (body.state === 'ONLINE_READY' && (missing.length > 0 || !body.eligible || !body.online)) return null;
  const presence = body.presence && typeof body.presence === 'object' ? body.presence : undefined;
  // Never show "Online · Ready for bookings" when the backend explicitly confirmed Redis presence is missing.
  const presenceConfirmedDead = presence?.checked === true && presence?.alive === false;
  const effectiveState: EligibilityState =
    body.state === 'ONLINE_READY' && presenceConfirmedDead ? 'ONLINE_NOT_READY' : body.state;
  const ready = effectiveState === 'ONLINE_READY';
  return {
    state: effectiveState,
    online: body.online,
    eligible: body.eligible,
    readyForBookings: ready,
    missingRequirements: missing,
    presence,
  };
}

/** Parse the 409 WORKER_NOT_ELIGIBLE body the backend returns when a request to go online is refused. */
export function parseNotEligibleError(data: unknown): { message: string; missing: MissingRequirement[] } | null {
  const body: any = data && typeof data === 'object' ? data : null;
  if (!body) return null;
  const code = body.code ?? body.error;
  if (code !== 'WORKER_NOT_ELIGIBLE') return null;
  const missing = parseMissing(body.missingRequirements);
  return {
    message: typeof body.message === 'string' && body.message.trim() ? body.message : 'You cannot go online yet.',
    missing,
  };
}

export type AvailabilityAction =
  | { kind: 'ENABLE_LOCATION'; label: string }
  | { kind: 'COMPLETE_SETUP'; label: string };

export interface AvailabilityView {
  label: string;
  subtext: string;
  tone: 'ready' | 'warning' | 'off' | 'unknown';
  /** Whether the switch is shown on. Only true when the backend confirms the partner is online. */
  switchOn: boolean;
  missing: MissingRequirement[];
  action: AvailabilityAction | null;
}

export function hasLocationRequirement(missing: MissingRequirement[] | undefined): boolean {
  return !!missing && missing.some((m) => m.code === 'LOCATION_REQUIRED');
}

/**
 * What to show for the availability card. `eligibility === null` means the backend has not answered (loading or
 * unreachable): the partner is NOT shown as online.
 */
export function describeAvailability(eligibility: WorkerEligibility | null): AvailabilityView {
  if (!eligibility) {
    return {
      label: 'Checking your status…',
      subtext: 'Confirming with HomeEase that you can receive bookings.',
      tone: 'unknown',
      switchOn: false,
      missing: [],
      action: null,
    };
  }

  const missing = eligibility.missingRequirements;

  if (eligibility.state === 'ONLINE_READY') {
    return {
      label: 'Online · Ready for bookings',
      subtext: 'You can receive matching service requests.',
      tone: 'ready',
      switchOn: true,
      missing: [],
      action: null,
    };
  }

  if (eligibility.state === 'ONLINE_NOT_READY') {
    return {
      label: 'Online · Getting ready',
      subtext: 'Waiting for your first location update. Keep the app open.',
      tone: 'warning',
      switchOn: true,
      missing: [],
      action: null,
    };
  }

  if (eligibility.state === 'INELIGIBLE' || missing.length > 0) {
    const first = missing[0]?.message ?? 'Complete your partner setup before going online.';
    const more = missing.length > 1 ? ` (${missing.length - 1} more step${missing.length > 2 ? 's' : ''})` : '';
    const action: AvailabilityAction = hasLocationRequirement(missing) && missing.length === 1
      ? { kind: 'ENABLE_LOCATION', label: 'Enable location' }
      : { kind: 'COMPLETE_SETUP', label: 'Complete setup' };
    return {
      label: hasLocationRequirement(missing) && missing.length === 1 ? 'Location required' : 'Not ready for bookings',
      subtext: `${first}${more}`,
      tone: 'warning',
      switchOn: false,
      missing,
      action,
    };
  }

  return {
    label: 'Offline · Not receiving jobs',
    subtext: 'Turn on when you are ready to accept bookings.',
    tone: 'off',
    switchOn: false,
    missing: [],
    action: null,
  };
}

/** The text for the header's location line. "Location required" only when the backend says that is what is missing. */
export function headerLocationText(
  eligibility: WorkerEligibility | null,
  locality: string | null | undefined,
): string {
  if (hasLocationRequirement(eligibility?.missingRequirements)) return 'Location required';
  return locality && locality.trim() ? locality : 'Locating…';
}
