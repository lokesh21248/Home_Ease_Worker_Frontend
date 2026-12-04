/**
 * Service proof photos. A partner must attach a real BEFORE and a real AFTER photo taken on the device; the app never
 * substitutes a stock picture. The only exception is an explicitly labelled test marker that can be created in a
 * development build that lacks the camera module, and that marker is never uploaded or treated as evidence.
 */

/** Marker for the dev-build-only test image. It is not a file and is never sent to the server. */
export const DEV_TEST_PROOF = 'dev-test-proof://not-a-photo';

export function isDevTestProof(value: string | null | undefined): boolean {
  return value === DEV_TEST_PROOF;
}

/** A photo the device actually produced (camera / gallery file), not a remote stock URL and not the test marker. */
export function isRealProofUri(value: string | null | undefined): boolean {
  if (typeof value !== 'string') return false;
  return /^(file|content|ph|assets-library):\/\//i.test(value) || value.startsWith('/');
}

export interface ProofCheck {
  ok: boolean;
  /** What to tell the partner when not ok. */
  message?: string;
  /** Real files to upload (the dev test marker is never in here). */
  upload: { before?: string; after?: string };
}

/**
 * Both proofs are required. `allowDevTestProof` is true only in development builds.
 */
export function checkProofs(
  before: string | null | undefined,
  after: string | null | undefined,
  allowDevTestProof: boolean,
): ProofCheck {
  const acceptable = (v: string | null | undefined) => isRealProofUri(v) || (allowDevTestProof && isDevTestProof(v));
  if (!acceptable(before) || !acceptable(after)) {
    const missing = !acceptable(before) && !acceptable(after) ? 'before and after' : !acceptable(before) ? 'before' : 'after';
    return {
      ok: false,
      message: `Add the ${missing} photo${missing === 'before and after' ? 's' : ''} of the work to complete this booking.`,
      upload: {},
    };
  }
  return {
    ok: true,
    upload: {
      before: isRealProofUri(before) ? (before as string) : undefined,
      after: isRealProofUri(after) ? (after as string) : undefined,
    },
  };
}
