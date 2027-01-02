import axios from 'axios';
import apiClient, { isJwtToken } from './client';
import { API_ENDPOINTS, BASE_API_URL, BASE_TRACKING_URL } from './endpoints';
import { resolveBookingUuid, isValidUuid } from '../utils/uuid';
import { DateAvailabilityRecord, DateSlotWindow, DaySchedule, TimeOffItem, WorkerScheduleSlot, WorkerTodaySchedule } from '../types';
import { parseEligibility, type WorkerEligibility } from '../services/workerEligibility';

export interface VerifyOtpResponse {
  token: string;
  userId: string;
  fullName: string;
  phoneNumber: string;
  email: string;
  role: 'WORKER' | string;
}

export interface RegisterWorkerPayload {
  fullName: string;
  phoneNumber: string;
  email: string;
  role: 'WORKER';
  gender?: string;
  dob?: string;
  address?: string;
  experienceYears?: number;
}

export interface UploadDocResponse {
  url: string;
  bucket: string;
}

export interface KycRegistrationPayload {
  fullName?: string;
  address: string;
  panNumber: string;
  panDocUrl: string;
  aadhaarDocUrl: string;
  bankAccountNo: string;
  bankIfsc: string;
  avatarUrl?: string;
  gender?: string;
  dob?: string;
  experienceYears?: number;
  serviceIds?: string[];
  subServiceIds?: string[];
}

export interface KycRegistrationResponse {
  workerId: string;
  isVerified: boolean;
  kycStatus?: string;
  isOnline?: boolean;
  rating?: number;
  jobsCompleted?: number;
}

export interface DutyStatusResponse {
  workerId: string;
  isOnline: boolean;
}

export interface AcceptBookingResponse {
  bookingId: string;
  status: string;
  workerId: string;
  workerName: string;
  workerPhone: string;
  userName: string;
  userPhone: string;
  userLat: number;
  userLng: number;
  totalAmount: number;
}

export interface VerifyPinResponse {
  bookingId: string;
  status: 'IN_PROGRESS' | string;
  startedAt: string;
}

export interface CompleteBookingResponse {
  bookingId: string;
  status: 'COMPLETED' | string;
  completedAt: string;
  paymentStatus: 'COMPLETED' | string;
  totalAmount: number;
}

export interface EarningsOverviewResponse {
  totalEarnings: number;
  totalCommissionPaid: number;
  netPayout: number;
  completedBookingsCount: number;
}

/**
 * Worker Partner API Service
 * Implements end-to-end HTTP integration for all endpoints in the HomeEase Worker Partner guide.
 */
/** Result of a live-tracking call: HTTP status (null = no response / network error) and body. */
export interface TrackingCallResult {
  status: number | null;
  data: any;
  /** Parsed server Retry-After hint (seconds) on HTTP 429 / 503 responses. */
  retryAfterSeconds?: number;
}

/**
 * The partner's signed JWT, or null. Tracking calls never fall back to a bare user id: the server rejects that
 * identity for live location, arrival and PIN, and a fabricated default id must never act for a real partner.
 */
function signedToken(): string | null {
  if (!apiClient.hasSignedSession()) return null;
  const t = apiClient.getAuthToken();
  return typeof t === 'string' && isJwtToken(t) ? t.trim() : null;
}

/** Safe diagnostic category for GET /workers/bookings/requests failures. */
export type BookingRequestErrorKind =
  | 'AUTH_REQUIRED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'RATE_LIMITED'
  | 'SERVER_ERROR'
  | 'HTTP_ERROR'
  | 'TIMEOUT'
  | 'NETWORK_ERROR'
  | 'INVALID_RESPONSE';

/** Typed error preserving HTTP status & safe diagnostic metadata without secrets or PII. */
export class BookingRequestsApiError extends Error {
  public readonly kind: BookingRequestErrorKind;
  public readonly status: number | null;
  public readonly code: string;
  public readonly retryable: boolean;

  constructor(
    kind: BookingRequestErrorKind,
    message: string,
    status: number | null = null,
    code: string = kind,
    retryable: boolean = kind === 'SERVER_ERROR' || kind === 'RATE_LIMITED' || kind === 'TIMEOUT' || kind === 'NETWORK_ERROR'
  ) {
    super(message);
    this.name = 'BookingRequestsApiError';
    this.kind = kind;
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

function sanitizeDiagnosticMessage(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  // Redact bearer tokens / JWT-like strings / long numeric codes if a proxy ever echoes them.
  const redacted = trimmed
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED_JWT]');
  return redacted.length > 240 ? redacted.slice(0, 240) : redacted;
}

export function classifyBookingRequestError(error: any): BookingRequestsApiError {
  if (error instanceof BookingRequestsApiError) {
    return error;
  }
  const status: number | null =
    typeof error?.response?.status === 'number'
      ? error.response.status
      : typeof error?.status === 'number'
        ? error.status
        : null;
  const serverMsg = sanitizeDiagnosticMessage(
    error?.response?.data?.message ?? error?.response?.data?.error,
    ''
  );
  const rawCode = typeof error?.code === 'string' ? error.code : '';
  const rawMsg = typeof error?.message === 'string' ? error.message : '';

  if (rawCode === 'AUTH_REQUIRED' || status === 401) {
    return new BookingRequestsApiError(
      'AUTH_REQUIRED',
      serverMsg || 'Your partner session expired or is missing. Sign in again to receive booking requests.',
      401,
      rawCode || 'AUTH_REQUIRED',
      false
    );
  }
  if (status === 403) {
    return new BookingRequestsApiError(
      'FORBIDDEN',
      serverMsg || 'Your account is not authorized to view booking requests.',
      403,
      'FORBIDDEN',
      false
    );
  }
  if (status === 404) {
    return new BookingRequestsApiError(
      'NOT_FOUND',
      serverMsg || 'Worker profile or booking requests endpoint was not found.',
      404,
      'NOT_FOUND',
      false
    );
  }
  if (status === 429 || (status !== null && status >= 500)) {
    return new BookingRequestsApiError(
      status === 429 ? 'RATE_LIMITED' : 'SERVER_ERROR',
      serverMsg || `HomeEase server busy (HTTP ${status}) while loading booking requests. Retrying shortly.`,
      status,
      `HTTP_${status}`,
      true
    );
  }
  if (status !== null && status >= 400) {
    return new BookingRequestsApiError(
      'HTTP_ERROR',
      serverMsg || `Request rejected (HTTP ${status}) while loading booking requests.`,
      status,
      `HTTP_${status}`,
      false
    );
  }
  if (rawCode === 'ECONNABORTED' || rawCode === 'ETIMEDOUT' || /timeout|timed out/i.test(rawMsg)) {
    return new BookingRequestsApiError(
      'TIMEOUT',
      'Request timed out while checking for new booking requests. Please retry.',
      null,
      rawCode || 'TIMEOUT',
      true
    );
  }
  return new BookingRequestsApiError(
    'NETWORK_ERROR',
    'Unable to reach HomeEase servers. Check your internet connection and retry.',
    null,
    rawCode || 'NETWORK_ERROR',
    true
  );
}

/** A refused or failed tracking / arrival call, carrying the server's stable code and user-safe message. */
export class TrackingApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number | null,
    public readonly retryAfterSeconds?: number
  ) {
    super(message);
    this.name = 'TrackingApiError';
  }
}

export function extractApiErrorMessage(error: any, fallback: string): string {
  const serverMessage =
    error?.response?.data?.message ||
    error?.data?.message ||
    error?.response?.data?.error;
  if (typeof serverMessage === 'string' && serverMessage.trim()) {
    return serverMessage.trim();
  }
  return error?.message || fallback;
}

class WorkerApiService {
  private inFlightRequests = new Map<string, Promise<any>>();

  private getRequiredUserId(actionLabel: string = 'perform this action'): string {
    const uid = apiClient.getUserId();
    if (!apiClient.hasSignedSession() || !uid || !isValidUuid(uid)) {
      throw new TrackingApiError('AUTH_REQUIRED', `Sign in with OTP to ${actionLabel}.`, 401);
    }
    return uid;
  }

  /**
   * Deduplicate concurrent identical read requests so simultaneous screen mounts/focuses
   * reuse a single in-flight promise.
   */
  private coalesceRequest<T>(key: string, loader: () => Promise<T>): Promise<T> {
    const existing = this.inFlightRequests.get(key);
    if (existing) {
      return existing as Promise<T>;
    }
    const promise = loader().finally(() => {
      this.inFlightRequests.delete(key);
    });
    this.inFlightRequests.set(key, promise);
    return promise;
  }

  // ==========================================
  // 1. Worker Auth & Registration
  // ==========================================

  /**
   * 1.1 Send OTP: POST /auth/otp/send
   */
  public async sendOtp(phoneNumber: string): Promise<{ success: boolean; message: string }> {
    try {
      const response = await apiClient.post(API_ENDPOINTS.AUTH.SEND_OTP, { phoneNumber });
      return {
        success: true,
        message: response.data?.message || 'OTP sent successfully to your mobile number.',
      };
    } catch (error: any) {
      const msg = extractApiErrorMessage(error, 'Failed to send OTP. Please check your network.');
      console.warn('[WorkerApi] sendOtp network notice:', msg);
      throw new Error(msg);
    }
  }

  /**
   * 1.2 Verify OTP: POST /auth/otp/verify
   */
  public async verifyOtp(phoneNumber: string, otpCode: string): Promise<VerifyOtpResponse> {
    try {
      const response = await apiClient.post<any>(API_ENDPOINTS.AUTH.VERIFY_OTP, {
        phoneNumber,
        otpCode,
      });

      const data = response.data?.data || response.data;
      if (data?.token) {
        apiClient.setAuthToken(data.token);
      }
      if (data?.userId) {
        apiClient.setUserId(data.userId);
      }

      return data;
    } catch (error: any) {
      const msg = extractApiErrorMessage(error, 'Invalid OTP code.');
      console.warn('[WorkerApi] verifyOtp network notice:', msg);
      throw new Error(msg);
    }
  }

  /**
   * 1.3 Register Worker Account: POST /users/register
   */
  public async registerWorker(data: RegisterWorkerPayload): Promise<any> {
    try {
      const response = await apiClient.post(API_ENDPOINTS.AUTH.REGISTER, data);
      return response.data;
    } catch (error: any) {
      const msg = extractApiErrorMessage(error, 'Failed to register worker profile.');
      console.warn('[WorkerApi] registerWorker notice:', msg);
      throw new Error(msg);
    }
  }

  // ==========================================
  // 2. Document Upload & KYC Registration
  // ==========================================

  private resolveMimeType(fileName?: string, explicitMimeType?: string): string {
    if (explicitMimeType && explicitMimeType.includes('/')) {
      return explicitMimeType;
    }
    const lower = (fileName || '').toLowerCase();
    if (lower.endsWith('.png')) return 'image/png';
    if (lower.endsWith('.webp')) return 'image/webp';
    if (lower.endsWith('.pdf')) return 'application/pdf';
    return 'image/jpeg';
  }

  /**
   * 2.1 Upload Worker Avatar: POST /upload/worker-profile/{workerId}
   */
  public async uploadWorkerProfilePhoto(
    workerId: string,
    fileUri: string,
    fileName: string = 'avatar.jpg',
    explicitMimeType?: string
  ): Promise<UploadDocResponse> {
    const validWorkerId = isValidUuid(workerId)
      ? workerId
      : this.getRequiredUserId('upload profile photo');

    if (!fileUri || fileUri.startsWith('file://mock')) {
      throw new Error('Please choose a real photo file before uploading.');
    }
    if (fileUri.startsWith('http://') || fileUri.startsWith('https://')) {
      return { url: fileUri, bucket: 'homeease-worker-profile' };
    }

    try {
      const url = API_ENDPOINTS.UPLOAD.WORKER_AVATAR(validWorkerId);
      const mimeType = this.resolveMimeType(fileName, explicitMimeType);
      const response = await apiClient.uploadFile<UploadDocResponse>(
        url,
        fileUri,
        'file',
        fileName,
        mimeType
      );
      return (response.data as any)?.data ?? response.data;
    } catch (error: any) {
      console.warn('[WorkerApi] uploadWorkerProfilePhoto failed:', error?.message);
      throw error;
    }
  }

  /**
   * 2.1 Upload PAN Document: POST /upload/worker-kyc/pan/{workerId}
   */
  public async uploadPanDocument(
    workerId: string,
    fileUri: string,
    fileName: string = 'pan_document.jpg',
    explicitMimeType?: string
  ): Promise<UploadDocResponse> {
    const validWorkerId = isValidUuid(workerId)
      ? workerId
      : this.getRequiredUserId('upload PAN document');

    if (!fileUri || fileUri.startsWith('file://mock')) {
      throw new Error('Please choose a real PAN document file before uploading.');
    }
    if (fileUri.startsWith('http://') || fileUri.startsWith('https://') || fileUri.startsWith('/api/v1/upload/')) {
      return { url: fileUri, bucket: 'homeease-worker-kyc' };
    }

    try {
      const url = API_ENDPOINTS.UPLOAD.PAN_DOC(validWorkerId);
      const mimeType = this.resolveMimeType(fileName, explicitMimeType);
      const response = await apiClient.uploadFile<UploadDocResponse>(
        url,
        fileUri,
        'file',
        fileName,
        mimeType
      );
      return (response.data as any)?.data ?? response.data;
    } catch (error: any) {
      console.warn('[WorkerApi] uploadPanDocument failed:', error?.message);
      throw error;
    }
  }

  /**
   * 2.1 Upload Aadhaar Document: POST /upload/worker-kyc/aadhaar/{workerId}
   */
  public async uploadAadhaarDocument(
    workerId: string,
    fileUri: string,
    fileName: string = 'aadhaar_document.jpg',
    explicitMimeType?: string
  ): Promise<UploadDocResponse> {
    const validWorkerId = isValidUuid(workerId)
      ? workerId
      : this.getRequiredUserId('upload Aadhaar document');

    if (!fileUri || fileUri.startsWith('file://mock')) {
      throw new Error('Please choose a real Aadhaar document file before uploading.');
    }
    if (fileUri.startsWith('http://') || fileUri.startsWith('https://') || fileUri.startsWith('/api/v1/upload/')) {
      return { url: fileUri, bucket: 'homeease-worker-kyc' };
    }

    try {
      const url = API_ENDPOINTS.UPLOAD.AADHAAR_DOC(validWorkerId);
      const mimeType = this.resolveMimeType(fileName, explicitMimeType);
      const response = await apiClient.uploadFile<UploadDocResponse>(
        url,
        fileUri,
        'file',
        fileName,
        mimeType
      );
      return (response.data as any)?.data ?? response.data;
    } catch (error: any) {
      console.warn('[WorkerApi] uploadAadhaarDocument failed:', error?.message);
      throw error;
    }
  }

  /**
   * 2.2 Submit Full KYC Details & Skill Tags: POST /workers/register-kyc
   */
  public async registerKyc(data: KycRegistrationPayload): Promise<KycRegistrationResponse> {
    const activeUserId = this.getRequiredUserId('submit KYC registration');
    const response = await apiClient.post<any>(
      API_ENDPOINTS.WORKER.REGISTER_KYC,
      { ...data, userId: activeUserId },
      {
        headers: { 'X-User-Id': activeUserId },
        params: { userId: activeUserId },
      }
    );
    const resData = (response.data as any)?.data ?? response.data;
    return {
      workerId: resData?.workerId || activeUserId,
      isVerified: resData?.isVerified ?? false,
      kycStatus: resData?.kycStatus,
      isOnline: resData?.isOnline ?? false,
      rating: resData?.rating ?? 5.0,
      jobsCompleted: resData?.jobsCompleted ?? 0,
    };
  }

  /**
   * 2.3 Get Worker Profile: GET /workers/profile
   */
  public getWorkerProfile(): Promise<any> {
    if (!apiClient.hasSignedSession()) {
      return Promise.resolve(null);
    }
    return this.coalesceRequest('workerProfile', async () => {
      try {
        const activeUserId = this.getRequiredUserId('load worker profile');
        const response = await apiClient.get(API_ENDPOINTS.WORKER.PROFILE, {
          headers: {
            'X-User-Id': activeUserId,
          },
          params: {
            userId: activeUserId,
          },
        });
        return (response.data as any)?.data ?? response.data;
      } catch (error: any) {
        const status: number | undefined = error?.status ?? error?.response?.status;
        if (status === 404) {
          return null;
        }
        console.warn('[WorkerApi] getWorkerProfile error:', status, error?.message);
        throw error;
      }
    });
  }

  /**
   * 2.4 Get Active Services Catalog: GET /services
   */
  public getServices(): Promise<any[]> {
    return this.coalesceRequest('servicesCatalog', async () => {
      try {
        const response = await apiClient.get<any[]>(API_ENDPOINTS.WORKER.SERVICES);
        const data = (response.data as any)?.data ?? response.data;
        return Array.isArray(data) ? data : [];
      } catch (error: any) {
        return [];
      }
    });
  }

  /**
   * 2.5 Get Sub-Services for a Service: GET /services/{serviceId}/sub-services
   */
  public async getSubServices(serviceId: string): Promise<any[]> {
    if (!serviceId) return [];
    try {
      const url = API_ENDPOINTS.WORKER.SUB_SERVICES(serviceId);
      const response = await apiClient.get<any[]>(url);
      const data = (response.data as any)?.data ?? response.data;
      return Array.isArray(data) ? data : [];
    } catch (error: any) {
      return [];
    }
  }

  // ==========================================
  // 3. Availability & Location Tracking
  // ==========================================

  /**
   * 3.1 Toggle Duty (Go Online / Offline): POST /workers/status
   */
  public async updateDutyStatus(isOnline: boolean, coords?: { lat: number; lng: number }): Promise<DutyStatusResponse> {
    if (!apiClient.hasSignedSession()) {
      throw new TrackingApiError('AUTH_REQUIRED', 'Sign in with OTP to sync online duty status with dispatch.', 401);
    }
    const activeUserId = this.getRequiredUserId('sync duty status');
    try {
      const payload: any = {
        isOnline,
        userId: activeUserId,
      };
      if (coords && coords.lat != null && coords.lng != null) {
        payload.lat = coords.lat;
        payload.lng = coords.lng;
      }
      const response = await apiClient.post<any>(
        API_ENDPOINTS.WORKER.STATUS,
        payload,
        {
          headers: {
            'X-User-Id': activeUserId,
          },
          params: {
            userId: activeUserId,
          },
        }
      );
      const data = (response.data as any)?.data ?? response.data;
      // The backend's answer is the only truth. If it does not say whether the partner is online, that is a failure,
      // never "whatever was requested" (that fabricated success and let the app show Online without confirmation).
      if (typeof data?.isOnline !== 'boolean') {
        throw new TrackingApiError(
          'DUTY_NOT_CONFIRMED',
          'HomeEase did not confirm your availability. Please try again.',
          502,
        );
      }
      return {
        workerId: data?.workerId || activeUserId,
        isOnline: data.isOnline,
      };
    } catch (error: any) {
      const errorMsg = extractApiErrorMessage(error, 'Failed to update duty status.');
      console.warn('[WorkerApi] updateDutyStatus rejected by server:', errorMsg);
      throw error;
    }
  }

  /**
   * The backend's verdict on whether this partner can receive bookings: GET /workers/eligibility.
   * Returns null when there is no signed-in session or the answer is not a well-formed verdict (= "unknown").
   * Network errors propagate so the caller can tell "unknown" from "refused".
   */
  public async getEligibility(): Promise<WorkerEligibility | null> {
    if (!apiClient.hasSignedSession()) return null;
    const activeUserId = this.getRequiredUserId('check availability');
    const response = await apiClient.get<any>(API_ENDPOINTS.WORKER.ELIGIBILITY, {
      headers: { 'X-User-Id': activeUserId },
      params: { userId: activeUserId },
    });
    return parseEligibility((response.data as any)?.data ?? response.data);
  }

  /**
   * Fetch Worker's Assigned Canonical Services: GET /workers/services
   */
  public async getWorkerServices(): Promise<{
    workerId?: string;
    serviceIds: string[];
    serviceNames: string[];
    subServiceIds: string[];
    subServiceNames: string[];
    services: any[];
  } | null> {
    if (!apiClient.hasSignedSession()) return null;
    const activeUserId = this.getRequiredUserId('load worker services');
    try {
      const response = await apiClient.get<any>(API_ENDPOINTS.WORKER.SERVICES_UPDATE, {
        headers: { 'X-User-Id': activeUserId },
        params: { userId: activeUserId },
      });
      const data = (response.data as any)?.data ?? response.data;
      return {
        workerId: data?.workerId,
        serviceIds: Array.isArray(data?.serviceIds) ? data.serviceIds.map(String) : [],
        serviceNames: Array.isArray(data?.serviceNames) ? data.serviceNames : [],
        subServiceIds: Array.isArray(data?.subServiceIds) ? data.subServiceIds.map(String) : [],
        subServiceNames: Array.isArray(data?.subServiceNames) ? data.subServiceNames : [],
        services: Array.isArray(data?.services) ? data.services : [],
      };
    } catch {
      return null;
    }
  }

  /**
   * Request admin approval for one or more supported services: POST /workers/services/request-approval
   */
  public async requestServiceApproval(serviceIds: string[], notes?: string): Promise<any> {
    if (!apiClient.hasSignedSession()) {
      throw new TrackingApiError('AUTH_REQUIRED', 'Sign in with OTP to request service approval.', 401);
    }
    const activeUserId = this.getRequiredUserId('request service approval');
    const response = await apiClient.post<any>(
      API_ENDPOINTS.WORKER.SERVICES_REQUEST_APPROVAL,
      { serviceIds, notes },
      {
        headers: { 'X-User-Id': activeUserId },
        params: { userId: activeUserId },
      }
    );
    return (response.data as any)?.data ?? response.data;
  }

  /**
   * Update selected service skills and working pincodes: POST /workers/services
   */
  public async updateWorkerServices(
    serviceIds?: string[],
    subServiceIds?: string[],
    workingPincodes?: string[] | string
  ): Promise<any> {
    if (!apiClient.hasSignedSession()) {
      throw new TrackingApiError('AUTH_REQUIRED', 'Sign in with OTP to sync services with the live server.', 401);
    }
    const activeUserId = this.getRequiredUserId('update services');
    try {
      const payload: any = {
        userId: activeUserId,
      };
      if (serviceIds && serviceIds.length > 0) payload.serviceIds = serviceIds;
      if (subServiceIds && subServiceIds.length > 0) payload.subServiceIds = subServiceIds;
      if (workingPincodes !== undefined) {
        payload.workingPincodes = Array.isArray(workingPincodes)
          ? workingPincodes.join(', ')
          : workingPincodes;
      }

      const response = await apiClient.post<any>(
        API_ENDPOINTS.WORKER.SERVICES_UPDATE,
        payload,
        {
          headers: { 'X-User-Id': activeUserId },
          params: { userId: activeUserId },
        }
      );
      return (response.data as any)?.data ?? response.data;
    } catch (err: any) {
      console.warn('[WorkerApi] updateWorkerServices error:', err?.message);
      throw err;
    }
  }

  /**
   * 3.2 GPS Location Heartbeat Ping: POST /workers/location & /workers/stream/ping
   */
  public async sendLocationHeartbeat(lat: number, lng: number, zone?: string): Promise<string> {
    if (!apiClient.hasSignedSession()) {
      throw new TrackingApiError('AUTH_REQUIRED', 'Signed session required for location heartbeat.', 401);
    }
    const activeUserId = this.getRequiredUserId('send location heartbeat');
    const cleanZone = typeof zone === 'string' && zone.trim() ? zone.trim() : undefined;

    // 1. Stream telemetry ping to /workers/stream/ping (Redis GEO set & TTL heartbeat)
    const streamPingPromise = apiClient
      .post(
        API_ENDPOINTS.WORKER.STREAM_PING,
        {
          workerId: activeUserId,
          lat,
          lng,
          heading: 0,
          speed: 0,
          ...(cleanZone ? { zone: cleanZone } : {}),
        },
        {
          headers: { 'X-User-Id': activeUserId },
          params: { userId: activeUserId },
        }
      )
      .then((res) => {
        const presence = res?.data?.presence;
        if (presence === 'IGNORED') {
          console.warn('[WorkerApi] /workers/stream/ping returned presence=IGNORED (worker offline, unverified, blocked, or invalid fix).');
          return { ok: false, presence: 'IGNORED' };
        }
        return { ok: true, presence: presence || 'ALIVE' };
      })
      .catch((err: any) => {
        const status = err?.response?.status ?? err?.status ?? 'network';
        console.warn(`[WorkerApi] /workers/stream/ping failed (status=${status}).`);
        return { ok: false, status };
      });

    // 2. Duty location write
    const locationWritePromise = apiClient.post(
      API_ENDPOINTS.WORKER.LOCATION,
      { lat, lng, userId: activeUserId },
      {
        headers: { 'X-User-Id': activeUserId },
        params: { userId: activeUserId },
      }
    );

    const [streamResult, response] = await Promise.all([streamPingPromise, locationWritePromise]);
    if (!streamResult.ok) {
      console.warn('[WorkerApi] Redis presence heartbeat did not confirm ALIVE; caller should refresh eligibility.');
    }
    const data = (response.data as any)?.message || response.data;
    return typeof data === 'string' ? data : 'Worker live location updated successfully.';
  }

  /**
   * 3.3 Check whether a 6-digit PIN code is active in Admin Service Areas (public endpoint).
   */
  public async checkServiceablePincode(
    pincode: string
  ): Promise<{ serviceable: boolean; pincode: string; areaName?: string; city?: string; state?: string; message?: string }> {
    const clean = (pincode || '').replace(/\D/g, '');
    if (clean.length !== 6) {
      return { serviceable: false, pincode: clean, message: 'PIN code must be exactly 6 digits.' };
    }
    const response = await apiClient.get<any>(API_ENDPOINTS.SERVICEABILITY.CHECK, {
      params: { pincode: clean },
    });
    const data = (response.data as any)?.data ?? response.data;
    return {
      serviceable: Boolean(data?.serviceable),
      pincode: data?.pincode || clean,
      areaName: data?.areaName || undefined,
      city: data?.city || undefined,
      state: data?.state || undefined,
      message: data?.message || undefined,
    };
  }

  public async getActiveServiceablePincodes(): Promise<
    Array<{ pincode: string; areaName?: string; city?: string; state?: string }>
  > {
    const response = await apiClient.get<any>(API_ENDPOINTS.SERVICEABILITY.ACTIVE_PINCODES);
    const data = (response.data as any)?.data ?? response.data;
    return Array.isArray(data) ? data : [];
  }

  public async updateLiveLocation(lat: number, lng: number, zone?: string): Promise<string> {
    return this.sendLocationHeartbeat(lat, lng, zone);
  }

  // ==========================================
  // 4. Job Dispatch, PIN Verification & Execution
  // ==========================================

  /**
   * 4.0 Get Live Job Dispatch Requests: GET /workers/bookings/requests
   * Returns an empty list ONLY when the backend responds HTTP 200 with an empty array.
   * Throws BookingRequestsApiError for missing auth, 401/403/404/5xx, timeout, network, or malformed responses.
   */
  public getJobRequests(): Promise<any[]> {
    if (!apiClient.hasSignedSession()) {
      return Promise.reject(
        new BookingRequestsApiError(
          'AUTH_REQUIRED',
          'Your partner session expired or is missing. Sign in again to receive booking requests.',
          401,
          'AUTH_REQUIRED',
          false
        )
      );
    }
    return this.coalesceRequest('jobRequests', async () => {
      let activeUserId: string;
      try {
        activeUserId = this.getRequiredUserId('load job requests');
      } catch (idErr: any) {
        throw classifyBookingRequestError({
          code: 'AUTH_REQUIRED',
          message: idErr?.message || 'Authenticated user identity is required.',
        });
      }
      try {
        const response = await apiClient.get<any[]>(API_ENDPOINTS.BOOKINGS.REQUESTS, {
          headers: { 'X-User-Id': activeUserId },
          params: { userId: activeUserId },
        });
        if (typeof response?.status === 'number' && response.status !== 200) {
          throw new BookingRequestsApiError(
            response.status >= 500 ? 'SERVER_ERROR' : 'HTTP_ERROR',
            `Unexpected HTTP ${response.status} while loading booking requests.`,
            response.status,
            `HTTP_${response.status}`,
            response.status >= 500
          );
        }
        const payload = (response?.data as any)?.data ?? response?.data;
        if (!Array.isArray(payload)) {
          throw new BookingRequestsApiError(
            'INVALID_RESPONSE',
            'Unexpected booking requests response format from server.',
            typeof response?.status === 'number' ? response.status : 200,
            'INVALID_RESPONSE',
            true
          );
        }
        return payload;
      } catch (error: any) {
        const classified = classifyBookingRequestError(error);
        console.warn('[WorkerApi] getJobRequests failed:', {
          kind: classified.kind,
          status: classified.status,
          code: classified.code,
          message: classified.message,
        });
        throw classified;
      }
    });
  }

  /**
   * 4.0b Get Worker Assigned Bookings: GET /workers/me/jobs
   */
  public async getWorkerJobs(): Promise<any[]> {
    try {
      return await this.getWorkerJobsStrict();
    } catch (error: any) {
      return [];
    }
  }

  /**
   * The same call, but a failed request THROWS. Use it when an empty list must mean "the backend says you hold no
   * jobs" (reconciling the screen with the server) rather than "the request failed".
   */
  public async getWorkerJobsStrict(): Promise<any[]> {
    if (!apiClient.hasSignedSession()) {
      throw new BookingRequestsApiError(
        'AUTH_REQUIRED',
        'Signed session required to reconcile active jobs.',
        401,
        'AUTH_REQUIRED',
        false
      );
    }
    const activeUserId = this.getRequiredUserId('load assigned jobs');
    const response = await apiClient.get<any[]>(API_ENDPOINTS.BOOKINGS.JOBS, {
      headers: { 'X-User-Id': activeUserId },
      params: { userId: activeUserId },
    });
    const data = (response.data as any)?.data ?? response.data;
    return Array.isArray(data) ? data : [];
  }

  /**
   * 4.1 Accept Assigned Booking: POST /workers/stream/bookings/{id}/accept
   * Atomic winner check — protected against concurrent race conditions
   */
  public async acceptBooking(bookingId: string): Promise<AcceptBookingResponse> {
    const resolvedBookingId = resolveBookingUuid(bookingId);
    const activeUserId = this.getRequiredUserId('accept booking');

    try {
      // 1. Phase 3 Atomic Stream Accept Endpoint
      const streamUrl = API_ENDPOINTS.BOOKINGS.STREAM_ACCEPT(resolvedBookingId);
      const response = await apiClient.post<any>(
        streamUrl,
        { workerId: activeUserId, userId: activeUserId },
        {
          headers: { 'X-User-Id': activeUserId },
          params: { userId: activeUserId },
        }
      );
      return (response.data as any)?.data ?? response.data;
    } catch (streamErr: any) {
      if (streamErr?.response?.status === 409 || streamErr?.status === 409) {
        const respData = streamErr?.response?.data || {};
        const errorCode = respData?.code || respData?.error || 'CONFLICT';
        const isScheduleConflict =
          errorCode === 'SCHEDULE_CONFLICT' || errorCode === 'WORKER_BUSY';
        const serverMessage =
          respData?.message ||
          (isScheduleConflict
            ? 'This booking conflicts with another confirmed job in your schedule.'
            : 'This job has already been accepted by another partner.');
        const conflictErr: any = new Error(serverMessage);
        conflictErr.status = 409;
        conflictErr.code = errorCode;
        conflictErr.isConflict = true;
        conflictErr.isScheduleConflict = isScheduleConflict;
        conflictErr.conflictingBookingId = respData?.conflictingBookingId;
        conflictErr.conflictStart = respData?.conflictStart;
        conflictErr.conflictEnd = respData?.conflictEnd;
        throw conflictErr;
      }

      // 2. Fallback to standard acceptance endpoint
      const url = API_ENDPOINTS.BOOKINGS.ACCEPT(resolvedBookingId);
      try {
        const response = await apiClient.post<any>(
          url,
          { userId: activeUserId },
          {
            headers: { 'X-User-Id': activeUserId },
            params: { userId: activeUserId },
          }
        );
        return (response.data as any)?.data ?? response.data;
      } catch (acceptErr: any) {
        if (acceptErr?.response?.status === 409 || acceptErr?.status === 409) {
          const respData = acceptErr?.response?.data || {};
          const errorCode = respData?.code || respData?.error || 'CONFLICT';
          const isScheduleConflict =
            errorCode === 'SCHEDULE_CONFLICT' || errorCode === 'WORKER_BUSY';
          const conflictErr: any = new Error(
            respData?.message ||
              (isScheduleConflict
                ? 'This booking conflicts with another confirmed job in your schedule.'
                : 'This job has already been accepted by another partner.')
          );
          conflictErr.status = 409;
          conflictErr.code = errorCode;
          conflictErr.isConflict = true;
          conflictErr.isScheduleConflict = isScheduleConflict;
          conflictErr.conflictingBookingId = respData?.conflictingBookingId;
          throw conflictErr;
        }
        throw acceptErr;
      }
    }
  }

  /**
   * 4.1.1 Upload Job Completion Photo Proof: POST /upload/job-proof/{bookingId}
   */
  public async uploadJobProof(
    bookingId: string,
    fileUri: string,
    type: string = 'completion'
  ): Promise<string> {
    const resolvedBookingId = resolveBookingUuid(bookingId);
    const url = API_ENDPOINTS.UPLOAD.JOB_PROOF(resolvedBookingId);
    const formData = new FormData();
    const filename = fileUri.split('/').pop() || `job_${type}_${Date.now()}.jpg`;
    formData.append('file', {
      uri: fileUri,
      name: filename,
      type: 'image/jpeg',
    } as any);

    const response = await apiClient.post(url, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      params: { type },
    });
    const uploadedUrl = (response.data as any)?.url || (response.data as any)?.data?.url;
    if (!uploadedUrl) {
      throw new Error('Server did not return an uploaded proof URL.');
    }
    return uploadedUrl;
  }

  /**
   * 4.2 Reject Assigned Booking: POST /workers/bookings/{bookingId}/reject
   */
  public async rejectBooking(bookingId: string, targetSubServiceId?: string): Promise<string> {
    const resolvedBookingId = resolveBookingUuid(bookingId);
    const activeUserId = this.getRequiredUserId('reject booking');
    const url = API_ENDPOINTS.BOOKINGS.REJECT(resolvedBookingId);
    const response = await apiClient.post(
      url,
      { targetSubServiceId, userId: activeUserId },
      {
        headers: { 'X-User-Id': activeUserId },
        params: { targetSubServiceId, userId: activeUserId },
      }
    );
    const data = (response.data as any)?.message || response.data;
    return typeof data === 'string'
      ? data
      : 'Booking request rejected.';
  }

  /**
   * 4.25 Start Travelling to Customer: POST /workers/bookings/{bookingId}/on-the-way
   */
  public async startTravelling(bookingId: string): Promise<any> {
    // Real outcome only: the previous version reported { success: true } even when the server refused.
    return this.bookingTransition(bookingId, API_ENDPOINTS.BOOKINGS.ON_THE_WAY(resolveBookingUuid(bookingId)));
  }

  /**
   * 4.28 Mark Arrival at Customer Location: POST /workers/bookings/{bookingId}/arrive
   *
   * The server now checks that the partner's latest GPS fix is near the customer's saved address. On refusal this
   * throws a TrackingApiError whose code is NOT_AT_DESTINATION or LOCATION_REQUIRED and whose message can be shown
   * to the partner as is. (It used to return { success: true } on any error, so the app showed "arrived" while the
   * booking was not.)
   */
  public async arriveAtCustomer(bookingId: string): Promise<any> {
    return this.bookingTransition(bookingId, API_ENDPOINTS.BOOKINGS.ARRIVE(resolveBookingUuid(bookingId)));
  }

  private async bookingTransition(bookingId: string, path: string): Promise<any> {
    const resolvedBookingId = resolveBookingUuid(bookingId);
    if (!resolvedBookingId) {
      throw new TrackingApiError('BAD_REQUEST', 'Invalid or missing booking ID.', 400);
    }
    const token = signedToken();
    if (!token) {
      throw new TrackingApiError('JWT_REQUIRED', 'Your session has expired. Please sign in again.', 401);
    }
    try {
      const response = await axios.post(`${BASE_API_URL}${path}`, {}, {
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        timeout: 10000,
      });
      return (response.data as any)?.data ?? response.data;
    } catch (error: any) {
      const status: number | null = error?.response?.status ?? null;
      const body = error?.response?.data ?? {};
      const message: string =
        body?.message || body?.error || (status === null ? 'No connection. Check your network and try again.' : 'Request failed.');
      throw new TrackingApiError(body?.code || (status === null ? 'NETWORK' : String(status)), message, status, body?.retryAfterSeconds);
    }
  }

  /**
   * 5.1 Publish one live GPS fix: POST {BASE_TRACKING_URL}/tracking/{bookingId}/location
   *
   * Identity is the signed JWT only. The previous version sent a hard-coded fallback worker UUID and an X-User-Id
   * header (which the server no longer trusts), swallowed every error, and on any failure posted the same fix a
   * second time to another endpoint. Now it returns the HTTP status so the upload loop can retry, stop or re-auth.
   */

  public async publishLiveLocation(
    bookingId: string,
    lat: number,
    lng: number,
    bearing: number | null = null,
    speed: number | null = null,
    accuracy: number | null = null,
    timestamp: number = Date.now(),
    clientSequence?: number
  ): Promise<TrackingCallResult> {
    const resolvedBookingId = resolveBookingUuid(bookingId);
    if (!resolvedBookingId) {
      return { status: 400, data: { error: 'bookingId is required for GPS upload' } };
    }
    const token = signedToken();
    if (!token) {
      console.warn(`[Tracking] GPS upload skipped for ${resolvedBookingId}: 401 (no signed JWT)`);
      return { status: 401, data: null };
    }
    const payload: Record<string, unknown> = {
      bookingId: resolvedBookingId,
      lat,
      lng,
      bearing: typeof bearing === 'number' && bearing >= 0 ? bearing : null,
      speed: typeof speed === 'number' && speed >= 0 ? speed : null,
      accuracy: typeof accuracy === 'number' && accuracy >= 0 ? accuracy : null,
      timestamp,
    };
    if (typeof clientSequence === 'number' && Number.isSafeInteger(clientSequence) && clientSequence > 0) {
      payload.clientSequence = clientSequence;
    }
    try {
      const response = await axios.post(`${BASE_TRACKING_URL}/tracking/${resolvedBookingId}/location`, payload, {
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        timeout: 6000,
      });
      return { status: response.status, data: response.data };
    } catch (error: any) {
      const httpStatus: number | null = error?.response?.status ?? null;
      const rawRetryAfter =
        error?.response?.headers?.['retry-after'] ??
        error?.response?.headers?.['Retry-After'] ??
        error?.response?.data?.retryAfterSeconds;
      let retryAfterSeconds: number | undefined;
      if (typeof rawRetryAfter === 'number' && Number.isFinite(rawRetryAfter) && rawRetryAfter > 0) {
        retryAfterSeconds = rawRetryAfter;
      } else if (typeof rawRetryAfter === 'string' && rawRetryAfter.trim()) {
        const numeric = Number(rawRetryAfter.trim());
        if (Number.isFinite(numeric) && numeric > 0) {
          retryAfterSeconds = numeric;
        } else {
          const parsedDate = Date.parse(rawRetryAfter);
          if (Number.isFinite(parsedDate)) {
            const deltaSec = Math.ceil((parsedDate - Date.now()) / 1000);
            if (deltaSec > 0) retryAfterSeconds = deltaSec;
          }
        }
      }
      return { status: httpStatus, data: error?.response?.data ?? null, retryAfterSeconds };
    }
  }

  /**
   * 5.1b End live tracking (assigned partner only): POST {BASE_TRACKING_URL}/tracking/{bookingId}/stop?reason=...
   */
  public async stopTrackingSession(bookingId: string, reason: string = 'STOPPED'): Promise<TrackingCallResult> {
    const resolvedBookingId = resolveBookingUuid(bookingId);
    if (!resolvedBookingId) {
      return { status: 400, data: { error: 'bookingId is required for GPS upload' } };
    }
    const token = signedToken();
    if (!token) return { status: 401, data: null };
    try {
      const response = await axios.post(
        `${BASE_TRACKING_URL}/tracking/${resolvedBookingId}/stop?reason=${encodeURIComponent(reason)}`,
        {},
        { headers: { Authorization: `Bearer ${token}` }, timeout: 6000 }
      );
      return { status: response.status, data: response.data };
    } catch (error: any) {
      const httpStatus: number | null = error?.response?.status ?? null;
      console.warn(`[Tracking] Stop tracking failed for ${resolvedBookingId}: HTTP ${httpStatus ?? 'NETWORK'}`);
      return { status: httpStatus, data: error?.response?.data ?? null };
    }
  }

  /**
   * 5.1c Tell the server WHY location is missing (PERMISSION_DENIED / GPS_DISABLED) or that it is OK again, so the
   * customer sees the real reason instead of a frozen marker: POST {BASE_API_URL}/tracking/{bookingId}/device-status
   */
  public async reportDeviceStatus(
    bookingId: string,
    state: 'OK' | 'PERMISSION_DENIED' | 'GPS_DISABLED'
  ): Promise<TrackingCallResult> {
    const resolvedBookingId = resolveBookingUuid(bookingId);
    if (!resolvedBookingId) {
      return { status: 400, data: { error: 'bookingId is required for GPS upload' } };
    }
    const token = signedToken();
    if (!token) return { status: 401, data: null };
    try {
      const response = await axios.post(
        // Core-owned endpoint via the non-v1 alias: today's production nginx sends /api/v1/tracking/{id}/... to the
        // tracking service (404) but /api/... to the core; the updated nginx config routes both to the core.
        `${BASE_API_URL.replace(/\/api\/v1\/?$/, '/api')}/tracking/${resolvedBookingId}/device-status`,
        { state },
        { headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, timeout: 6000 }
      );
      return { status: response.status, data: response.data };
    } catch (error: any) {
      return { status: error?.response?.status ?? null, data: error?.response?.data ?? null };
    }
  }

  /**
   * 5.1d Provider road route for the booking (core): GET {BASE_API_URL}/tracking/{bookingId}/route?reason=...
   * Origin = this partner's latest server-side fix, destination = the booking's saved address. Returns real road
   * distance, traffic-aware duration, the encoded polyline and the provider's turn-by-turn steps.
   */
  public async getBookingRoute(
    bookingId: string,
    reason: 'INITIAL' | 'PERIODIC' | 'OFF_ROUTE' = 'PERIODIC'
  ): Promise<TrackingCallResult> {
    const resolvedBookingId = resolveBookingUuid(bookingId);
    if (!resolvedBookingId) {
      return { status: 400, data: { error: 'bookingId is required for GPS upload' } };
    }
    const token = signedToken();
    if (!token) return { status: 401, data: null };
    try {
      const response = await axios.get(`${BASE_API_URL}/tracking/${resolvedBookingId}/route`, {
        params: { reason },
        headers: { Authorization: `Bearer ${token}` },
        timeout: 12000,
      });
      return { status: response.status, data: response.data };
    } catch (error: any) {
      return { status: error?.response?.status ?? null, data: error?.response?.data ?? null };
    }
  }

  /**
   * 5.2 Fetch Live Distance and ETA from Port 8082 Tracking Microservice
   */
  public async getLiveDistanceAndEta(
    bookingId: string,
    customerLat: number,
    customerLng: number
  ): Promise<{ distanceKm: number; etaMinutes: number } | null> {
    const resolvedBookingId = resolveBookingUuid(bookingId);
    const token = signedToken();
    if (!token || !resolvedBookingId) {
      return null;
    }
    try {
      const url = `${BASE_TRACKING_URL}${API_ENDPOINTS.TRACKING.DISTANCE}`;
      const response = await axios.get(url, {
        params: {
          bookingId: resolvedBookingId,
          customerLat,
          customerLng,
        },
        headers: {
          Authorization: `Bearer ${token}`,
        },
        timeout: 5000,
      });
      const data = response.data;
      if (data && typeof data.distanceKm === 'number') {
        return {
          distanceKm: Number(data.distanceKm.toFixed(1)),
          etaMinutes: Math.max(1, Math.round(data.etaMinutes || 1)),
        };
      }
    } catch (error: any) {
      // non-critical
    }
    return null;
  }

  /**
   * 5.3 Fetch Driving Route polyline between Partner GPS and Customer destination
   * GET /api/v1/tracking/route?startLat=...&startLng=...&destLat=...&destLng=...
   */
  public async getDrivingRoute(
    startLat: number,
    startLng: number,
    destLat: number,
    destLng: number
  ): Promise<{ coordinates: [number, number][]; distanceText?: string; durationText?: string } | null> {
    const token = signedToken();
    if (!token) {
      return null;
    }
    try {
      const url = `${BASE_TRACKING_URL}${API_ENDPOINTS.TRACKING.ROUTE}`;
      const response = await axios.get(url, {
        params: {
          startLat,
          startLng,
          destLat,
          destLng,
        },
        headers: {
          Authorization: `Bearer ${token}`,
        },
        timeout: 6000,
      });
      const data = response.data;
      if (data && data.found && Array.isArray(data.coordinates)) {
        return {
          coordinates: data.coordinates,
          distanceText: data.distanceText,
          durationText: data.durationText,
        };
      }
    } catch (err: any) {
      // non-critical fallback
    }
    return null;
  }

  /**
   * 4.3 Verify Customer PIN & Start Work: POST /workers/bookings/{bookingId}/verify-pin
   */
  public async verifyBookingPin(
    bookingId: string,
    pinCode: string
  ): Promise<VerifyPinResponse> {
    const resolvedBookingId = resolveBookingUuid(bookingId);
    const activeUserId = this.getRequiredUserId('verify customer PIN');
    const url = API_ENDPOINTS.BOOKINGS.VERIFY_PIN(resolvedBookingId);

    const response = await apiClient.post<any>(
      url,
      { pinCode: pinCode.trim(), userId: activeUserId },
      {
        headers: { 'X-User-Id': activeUserId },
        params: { userId: activeUserId },
      }
    );
    return (response.data as any)?.data ?? response.data;
  }

  /**
   * 4.4 Add Extra Sub-Service (Upsell): POST /workers/bookings/{bookingId}/add-sub-service
   */
  public async addSubService(
    bookingId: string,
    subServiceId: string,
    quantity: number = 1
  ): Promise<any> {
    const resolvedBookingId = resolveBookingUuid(bookingId);
    const url = API_ENDPOINTS.BOOKINGS.ADD_SUB_SERVICE(resolvedBookingId);
    const response = await apiClient.post(url, { subServiceId, quantity });
    return (response.data as any)?.data ?? response.data;
  }

  /**
   * 4.4.1 Request Additional Service Time: POST /workers/bookings/{bookingId}/extensions
   */
  public async requestBookingExtension(
    bookingId: string,
    additionalMinutes: number,
    reason?: string
  ): Promise<any> {
    const resolvedBookingId = resolveBookingUuid(bookingId);
    const activeUserId = this.getRequiredUserId('request additional service time');
    const url = API_ENDPOINTS.BOOKINGS.REQUEST_EXTENSION(resolvedBookingId);
    try {
      const response = await apiClient.post<any>(
        url,
        { additionalMinutes, reason: reason?.trim() || undefined },
        {
          headers: { 'X-User-Id': activeUserId },
          params: { userId: activeUserId },
        }
      );
      return (response.data as any)?.data ?? response.data;
    } catch (err: any) {
      if (err?.response?.status === 409 || err?.status === 409) {
        const respData = err?.response?.data || {};
        const conflictErr: any = new Error(
          respData?.message || 'Extension overlaps with another scheduled booking in your calendar.'
        );
        conflictErr.status = 409;
        conflictErr.code = respData?.code || respData?.error || 'SCHEDULE_CONFLICT';
        conflictErr.isScheduleConflict = true;
        throw conflictErr;
      }
      throw err;
    }
  }

  /**
   * 4.4.2 List Booking Extensions: GET /bookings/{bookingId}/extensions
   */
  public async getBookingExtensions(bookingId: string): Promise<any[]> {
    const resolvedBookingId = resolveBookingUuid(bookingId);
    const url = API_ENDPOINTS.BOOKINGS.EXTENSIONS(resolvedBookingId);
    const response = await apiClient.get<any>(url);
    const data = (response.data as any)?.data ?? response.data;
    return Array.isArray(data) ? data : [];
  }

  /**
   * 4.5 Complete Job: POST /workers/bookings/{bookingId}/complete
   */
  public async completeBooking(bookingId: string): Promise<CompleteBookingResponse> {
    const resolvedBookingId = resolveBookingUuid(bookingId);
    const activeUserId = this.getRequiredUserId('complete booking');
    try {
      const url = API_ENDPOINTS.BOOKINGS.COMPLETE(resolvedBookingId);
      const response = await apiClient.post<any>(
        url,
        { userId: activeUserId },
        {
          headers: { 'X-User-Id': activeUserId },
          params: { userId: activeUserId },
        }
      );
      return (response.data as any)?.data ?? response.data;
    } catch (error: any) {
      console.warn('[WorkerApi] completeBooking error:', error?.message);
      throw error;
    }
  }

  /**
   * 4.6 Get Single Booking Details: GET /bookings/{bookingId}
   */
  public async getBookingDetails(bookingId: string): Promise<any> {
    const resolvedBookingId = resolveBookingUuid(bookingId);
    try {
      const response = await apiClient.get(API_ENDPOINTS.BOOKINGS.DETAILS(resolvedBookingId));
      return (response.data as any)?.data ?? response.data;
    } catch (error: any) {
      return null;
    }
  }

  // ==========================================
  // 5. Worker Earnings & Payout Summary
  // ==========================================

  /**
   * 5.1 Get Earnings Overview: GET /workers/earnings
   */
  public async getEarnings(): Promise<EarningsOverviewResponse> {
    if (!apiClient.hasSignedSession()) {
      return {
        totalEarnings: 0,
        totalCommissionPaid: 0,
        netPayout: 0,
        completedBookingsCount: 0,
      };
    }
    const activeUserId = this.getRequiredUserId('load earnings');
    try {
      const response = await apiClient.get<any>(API_ENDPOINTS.WORKER.EARNINGS, {
        headers: { 'X-User-Id': activeUserId },
        params: { userId: activeUserId },
      });
      const data = (response.data as any)?.data ?? response.data;
      return {
        totalEarnings: Number(data?.totalEarnings ?? 0),
        totalCommissionPaid: Number(data?.totalCommissionPaid ?? 0),
        netPayout: Number(data?.netPayout ?? 0),
        completedBookingsCount: Number(data?.completedBookingsCount ?? 0),
      };
    } catch (error: any) {
      return {
        totalEarnings: 0,
        totalCommissionPaid: 0,
        netPayout: 0,
        completedBookingsCount: 0,
      };
    }
  }

  // ==========================================
  // 6. Push Notifications & FCM Token
  // ==========================================

  public async updateFcmToken(fcmToken: string): Promise<void> {
    if (!apiClient.hasSignedSession()) {
      return;
    }
    const activeUserId = apiClient.getUserId();
    if (!activeUserId) return;
    try {
      await apiClient.post(API_ENDPOINTS.NOTIFICATIONS.UPDATE_FCM_TOKEN, {
        fcmToken,
        userId: activeUserId,
      }, {
        headers: { 'X-User-Id': activeUserId },
      });
    } catch (e) {
      // Quietly ignore background push token sync notices
    }
  }

  // ==========================================
  // 7. Worker Schedules & Availability
  // ==========================================

  /**
   * The partner's configured weekly hours, exactly as stored by the backend.
   * It never invents hours: signed out means nothing is configured ([]), and a failed request THROWS so the screen can
   * say so and offer a retry. (The old fallback returned "Mon-Sat 8:00-20:00" for a signed-out partner and for any
   * network or server error, which made an outage look like real working hours.)
   */
  public async getWeeklyAvailability(): Promise<DaySchedule[]> {
    if (!apiClient.hasSignedSession()) {
      return [];
    }
    const activeUserId = this.getRequiredUserId('load weekly availability');
    const response = await apiClient.get<any>(API_ENDPOINTS.WORKER.AVAILABILITY, {
      headers: { 'X-User-Id': activeUserId },
      params: { userId: activeUserId },
    });
    const data = (response.data as any)?.data ?? response.data;
    return Array.isArray(data) ? data : [];
  }

  public async saveWeeklyAvailability(schedule: DaySchedule[]): Promise<any> {
    const activeUserId = this.getRequiredUserId('save weekly availability');
    const response = await apiClient.post(
      API_ENDPOINTS.WORKER.AVAILABILITY,
      { schedule, userId: activeUserId },
      {
        headers: { 'X-User-Id': activeUserId },
        params: { userId: activeUserId },
      }
    );
    return (response.data as any)?.data ?? response.data;
  }

  public async getDateAvailability(startDate?: string, endDate?: string): Promise<DateAvailabilityRecord[]> {
    if (!apiClient.hasSignedSession()) {
      return [];
    }
    const activeUserId = this.getRequiredUserId('load per-date availability');
    const params: Record<string, string> = { userId: activeUserId };
    if (startDate) params.startDate = startDate;
    if (endDate) params.endDate = endDate;
    const response = await apiClient.get<any>(API_ENDPOINTS.WORKER.AVAILABILITY_DATES, {
      headers: { 'X-User-Id': activeUserId },
      params,
    });
    const data = (response.data as any)?.data ?? response.data;
    return Array.isArray(data) ? data : [];
  }

  public async saveDateAvailability(
    date: string,
    slots: DateSlotWindow[],
    serviceId?: string | null,
    timezone = 'Asia/Kolkata'
  ): Promise<DateAvailabilityRecord> {
    const activeUserId = this.getRequiredUserId('save per-date availability');
    const response = await apiClient.put<any>(
      API_ENDPOINTS.WORKER.AVAILABILITY_DATE_DETAIL(date),
      {
        date,
        serviceId: serviceId || null,
        timezone,
        slots,
      },
      {
        headers: { 'X-User-Id': activeUserId },
        params: { userId: activeUserId },
      }
    );
    return (response.data as any)?.data ?? response.data;
  }

  public async getTimeOff(): Promise<TimeOffItem[]> {
    if (!apiClient.hasSignedSession()) {
      return [];
    }
    const activeUserId = this.getRequiredUserId('load time-off');
    // A failed request throws (an empty list means "no blocked dates", not "we could not load them").
    const response = await apiClient.get<any>(API_ENDPOINTS.WORKER.TIME_OFF, {
      headers: { 'X-User-Id': activeUserId },
      params: { userId: activeUserId },
    });
    const data = (response.data as any)?.data ?? response.data;
    return Array.isArray(data) ? data : [];
  }

  public async addTimeOff(startDate: string, endDate: string, reason?: string): Promise<any> {
    const activeUserId = this.getRequiredUserId('add time-off');
    const response = await apiClient.post(
      API_ENDPOINTS.WORKER.TIME_OFF,
      {
        startDate,
        endDate,
        reason,
        userId: activeUserId,
      },
      {
        headers: { 'X-User-Id': activeUserId },
        params: { userId: activeUserId },
      }
    );
    return (response.data as any)?.data ?? response.data;
  }

  public async deleteTimeOff(id: string): Promise<any> {
    const activeUserId = this.getRequiredUserId('delete time-off');
    const response = await apiClient.delete(API_ENDPOINTS.WORKER.TIME_OFF_DETAIL(id), {
      headers: { 'X-User-Id': activeUserId },
      params: { userId: activeUserId },
    });
    return (response.data as any)?.data ?? response.data;
  }

  public getTodaySchedule(): Promise<WorkerTodaySchedule> {
    if (!apiClient.hasSignedSession()) {
      return Promise.resolve({
        date: new Date().toISOString().split('T')[0],
        totalJobsToday: 0,
        completedCount: 0,
        schedule: [],
      });
    }
    return this.coalesceRequest('todaySchedule', async () => {
      const activeUserId = this.getRequiredUserId('load today schedule');
      // Never swallow API errors into an empty schedule; callers must surface load failure with retry.
      const response = await apiClient.get<any>(API_ENDPOINTS.WORKER.SCHEDULE_TODAY, {
        headers: { 'X-User-Id': activeUserId },
        params: { userId: activeUserId },
      });
      const data = (response.data as any)?.data ?? response.data;
      return {
        date: data?.date || new Date().toISOString().split('T')[0],
        totalJobsToday: Number(data?.totalJobsToday ?? (data?.schedule?.length || 0)),
        completedCount: Number(data?.completedCount ?? 0),
        schedule: Array.isArray(data?.schedule) ? data.schedule : [],
      };
    });
  }

  public getUpcomingSchedule(): Promise<WorkerScheduleSlot[]> {
    if (!apiClient.hasSignedSession()) {
      return Promise.resolve([]);
    }
    return this.coalesceRequest('upcomingSchedule', async () => {
      const activeUserId = this.getRequiredUserId('load upcoming schedule');
      // Never swallow API errors into an empty list; callers must surface load failure with retry.
      const response = await apiClient.get<any>(API_ENDPOINTS.WORKER.SCHEDULE_UPCOMING, {
        headers: { 'X-User-Id': activeUserId },
        params: { userId: activeUserId },
      });
      const data = (response.data as any)?.data ?? response.data;
      return Array.isArray(data) ? data : [];
    });
  }
}

export const workerApiService = new WorkerApiService();
export default workerApiService;
