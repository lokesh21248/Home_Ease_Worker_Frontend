import { Job } from '../types';
import { computeExpectedCompletionAt, formatIstTime, formatReadableDuration } from './schedule';

/**
 * Maps incoming backend booking payload (from GET /workers/bookings/requests, WebSocket push, or active booking)
 * into a typed Job object for AppContext.tsx and UI components.
 * Guarantees that job.id and job.bookingId are BOTH the real Booking UUID without dummy/mock fallbacks.
 */
/** Canonical check for whether a booking/job is a SCHEDULED appointment (never runs live GPS tracking). */
export function isScheduledBooking(
  job?: { bookingType?: string | null; scheduledAt?: string | null } | null
): boolean {
  if (!job) return false;
  const raw = String(job.bookingType || '').trim().toUpperCase();
  if (raw === 'SCHEDULED') return true;
  if (raw === 'INSTANT') return false;
  return Boolean(job.scheduledAt);
}

/** Backend PaymentMode (COD / UPI / CARD / NET_BANKING) or an already-friendly label -> the app's wording. */
export function normalizePaymentMode(raw: unknown): Job['paymentMode'] {
  const value = String(raw ?? '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (!value) return undefined as unknown as Job['paymentMode'];
  if (value === 'COD' || value === 'CASH' || value === 'CASH_ON_DELIVERY') return 'Cash on Delivery';
  if (value === 'UPI' || value === 'UPI_AT_DESTINATION') return 'UPI at Destination';
  if (value === 'CARD' || value === 'NET_BANKING' || value === 'ONLINE' || value === 'ONLINE_PRE_PAID' || value === 'ONLINE_PREPAID') {
    return 'Online Pre-paid';
  }
  return undefined as unknown as Job['paymentMode'];
}

export const mapBackendBookingToJob = (item: any): Job => {
  const bookingId = item.bookingId || item.id || '';
  const totalAmount = Number(item.totalAmount ?? item.price ?? 0);
  const explicitPayout = item.workerPayout ?? item.workerPayoutSnapshot ?? item.netPayout;
  const hasExplicitPayout = explicitPayout !== undefined && explicitPayout !== null && Number.isFinite(Number(explicitPayout));
  const taxAmount = Number(item.taxAmount ?? 0);
  const preTaxAmount = Math.max(0, totalAmount - (Number.isFinite(taxAmount) ? taxAmount : 0));
  const commissionBasis = preTaxAmount > 0 ? preTaxAmount : totalAmount;
  const netPayout = hasExplicitPayout
    ? Math.max(0, Math.round(Number(explicitPayout) * 100) / 100)
    : Math.max(0, Math.round(preTaxAmount * 0.80 * 100) / 100);
  const explicitCommission = item.platformCommission ?? item.platformCommissionSnapshot ?? item.commission;
  const commission = explicitCommission !== undefined && explicitCommission !== null && Number.isFinite(Number(explicitCommission))
    ? Math.round(Number(explicitCommission) * 100) / 100
    : Math.max(0, Math.round((preTaxAmount - netPayout) * 100) / 100);
  const baseDurationMins = Number(
    item.confirmedDurationMinutes ?? item.durationMinutes ?? item.estimatedMinutes ?? 0
  );
  const extendedMins = Number(item.extendedDurationMinutes ?? 0);
  const durationMins = baseDurationMins > 0 ? baseDurationMins + Math.max(0, extendedMins) : 0;
  const formattedDuration =
    durationMins > 0
      ? formatReadableDuration(durationMins)
      : item.estimatedDuration || '1 hour';

  let scheduledDate = 'Today';
  let scheduledTime = 'Immediate';
  const expectedCompletionAt =
    item.expectedCompletionAt ||
    item.scheduledEndAt ||
    computeExpectedCompletionAt(item.scheduledAt, durationMins > 0 ? durationMins : 60);
  if (item.scheduledAt) {
    try {
      const d = new Date(item.scheduledAt);
      const today = new Date();
      const isToday = d.toDateString() === today.toDateString();
      const tomorrow = new Date(today);
      tomorrow.setDate(tomorrow.getDate() + 1);
      const isTomorrow = d.toDateString() === tomorrow.toDateString();

      if (isToday) {
        scheduledDate = 'Today';
      } else if (isTomorrow) {
        scheduledDate = 'Tomorrow';
      } else {
        scheduledDate = d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
      }

      const startLabel = formatIstTime(item.scheduledAt) || d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const endLabel = expectedCompletionAt ? formatIstTime(expectedCompletionAt) : '';
      scheduledTime = endLabel ? `${startLabel} – ${endLabel}` : startLabel;
    } catch {}
  }

  const rawBookingType = String(item.bookingType || '').trim().toUpperCase();
  const bookingType: 'INSTANT' | 'SCHEDULED' =
    rawBookingType === 'INSTANT' || rawBookingType === 'SCHEDULED'
      ? (rawBookingType as 'INSTANT' | 'SCHEDULED')
      : item.estimatedArrivalMinutes ? 'INSTANT' : 'SCHEDULED';

  const userLat = Number(
    item.customerLat ?? item.userLat ?? item.latitude ?? item.location?.latitude ?? 17.448293
  );
  const userLng = Number(
    item.customerLng ?? item.userLng ?? item.longitude ?? item.location?.longitude ?? 78.374182
  );

  const rawAddress =
    item.customerAddress ||
    item.address ||
    item.recipientAddress ||
    item.location?.address ||
    'Customer Location';

  const statusRaw = (item.status || '').toUpperCase();
  let mappedStatus: Job['status'] = 'requested';
  if (statusRaw === 'SEARCHING' || statusRaw === 'REQUESTED' || statusRaw === 'PENDING') {
    mappedStatus = 'requested';
  } else if (statusRaw === 'ACCEPTED' || statusRaw === 'CONFIRMED') {
    mappedStatus = 'accepted';
  } else if (statusRaw === 'ON_THE_WAY' || statusRaw === 'TRAVELLING') {
    mappedStatus = 'travelling';
  } else if (statusRaw === 'ARRIVED') {
    mappedStatus = 'arrived';
  } else if (statusRaw === 'IN_PROGRESS' || statusRaw === 'STARTED') {
    mappedStatus = 'started';
  } else if (statusRaw === 'COMPLETED') {
    mappedStatus = 'completed';
  } else if (statusRaw === 'CANCELLED') {
    mappedStatus = 'cancelled';
  }

  return {
    id: bookingId,
    bookingId: bookingId,
    jobId: item.jobId || `#HE-${bookingId ? bookingId.slice(0, 4).toUpperCase() : 'REQ'}`,
    customer: {
      id: item.customerId || item.user?.userId || `cust-${bookingId.slice(0, 8)}`,
      name: item.customerName || item.customer?.name || item.recipientName || item.user?.name || item.user?.fullName || 'Customer',
      phone: item.customerPhone || item.customer?.phone || item.recipientPhone || item.user?.phone || item.user?.phoneNumber || '',
      avatar: item.customerAvatar || item.customer?.avatar || undefined,
      rating: typeof item.customerRating === 'number' ? item.customerRating : 5.0,
      totalBookings: item.totalBookings ?? 1,
    },
    serviceId: item.serviceId || 'srv-general',
    serviceName: item.serviceName || item.subServiceName || 'Home Service',
    category: item.category || item.serviceName || 'Home Services',
    location: {
      address: rawAddress,
      landmark: item.landmark || item.location?.landmark || '',
      city: item.city || item.location?.city || '',
      pincode: item.pincode || item.servicePincode || item.location?.pincode || '',
      latitude: userLat,
      longitude: userLng,
      distanceKm: typeof item.distanceKm === 'number' ? item.distanceKm : 0,
    },
    scheduledDate,
    scheduledTime,
    scheduledAt: item.scheduledAt,
    scheduledEndAt: item.scheduledEndAt || expectedCompletionAt || undefined,
    expectedCompletionAt: expectedCompletionAt || undefined,
    expiresAt: typeof item.expiresAt === 'string' && item.expiresAt.trim() ? item.expiresAt.trim() : undefined,
    bookingType,
    estimatedArrivalMinutes: item.estimatedArrivalMinutes,
    price: totalAmount,
    totalAmount: totalAmount,
    commission,
    netPayout,
    status: mappedStatus,
    pinCode: undefined, // Never exposed to worker frontend; worker must obtain it manually from customer
    subServices: item.subServices || [],
    instructions: item.instructions || item.cancellationReason || '',
    // What the customer chose, as the backend says it. When the backend did not say, it is NOT guessed (the old
    // fallback 'Online Payment' told partners to expect an online payment for cash-on-delivery bookings).
    paymentMode: normalizePaymentMode(item.paymentMethod || item.paymentMode),
    paymentStatus: item.paymentStatus || 'PENDING',
    estimatedDuration: formattedDuration,
    durationMinutes: durationMins > 0 ? durationMins : undefined,
    confirmedDurationMinutes: baseDurationMins > 0 ? baseDurationMins : undefined,
    extendedDurationMinutes: extendedMins > 0 ? extendedMins : 0,
    workerBufferMinutes: item.workerBufferMinutes != null ? Number(item.workerBufferMinutes) : undefined,
    allowAdditionalTime: item.allowAdditionalTime !== undefined ? Boolean(item.allowAdditionalTime) : true,
    maxExtensionMinutes: item.maxExtensionMinutes != null ? Number(item.maxExtensionMinutes) : 120,
    pendingExtension: item.pendingExtension || (Array.isArray(item.extensions) ? item.extensions.find((e: any) => e?.status === 'PENDING') || null : null),
    extensions: Array.isArray(item.extensions) ? item.extensions : undefined,
    pricingVersion: item.pricingVersion != null ? Number(item.pricingVersion) : undefined,
    includedTasks: Array.isArray(item.includedTasks) ? item.includedTasks : undefined,
    excludedTasks: Array.isArray(item.excludedTasks) ? item.excludedTasks : undefined,
    equipmentRequirements: item.equipmentRequirements || undefined,
    requireCompletionPhoto: typeof item.requireCompletionPhoto === 'boolean' ? item.requireCompletionPhoto : undefined,
    requireStartPin: typeof item.requireStartPin === 'boolean' ? item.requireStartPin : undefined,
    timeline: item.timeline || {},
  };
};

/**
 * Returns true only when the booking offer carries a valid expiresAt timestamp that is at or before nowMs.
 * Offers without an expiresAt timestamp are preserved so legacy payloads are never erroneously hidden.
 */
export function isJobOfferExpired(
  job: Pick<Job, 'expiresAt'> | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!job?.expiresAt || typeof job.expiresAt !== 'string') return false;
  const parsed = Date.parse(job.expiresAt);
  if (!Number.isFinite(parsed)) return false;
  return parsed <= nowMs;
}
