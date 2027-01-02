/**
 * TrackingLifecycleManager.ts - Worker App: live GPS broadcasting for ONE booking while the partner travels.
 *
 *  - Foreground watcher + Android foreground-service background task (expo-location / expo-task-manager).
 *  - Cadence (trackingPolicy.uploadIntervalMs): every 5 s while travelling, 3 s near the customer. The OS watchers
 *    use no distance filter, so a partner waiting at a signal keeps reporting; uploads are throttled here.
 *  - Rejected or missing fixes are shown to the partner (WEAK_GPS) rather than dropped silently.
 *  - Offline: keeps only the newest unsent fix and retries with exponential backoff (2 s -> 30 s).
 *  - Server answers drive the loop: 401 -> sign in again; 403/409/410 -> tracking is over (arrived / not assigned /
 *    cancelled); 422 -> that one fix was rejected; 429/5xx/network -> retry.
 *  - Permission denied / GPS switched off are reported to the server (device-status), so the customer sees why.
 *  - The active booking is persisted, so a background fix delivered after the OS restarted the JS runtime is still
 *    attributed to the right booking.
 *
 * Identity is the partner's signed JWT only (see workerApiService.signedToken).
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { AppState, type NativeEventSubscription } from 'react-native';
import workerApiService from '../api/workerApiService';
import { apiClient, isJwtToken } from '../api/client';
import { pendingTravelFix, type TripScope } from './trackingOffline';
import { storageService } from './storageService';
import {
  LatestFixBuffer,
  isFreshDeviceFix,
  missingDeviceFix,
  MISSING_FIX_RECOVERY_MS,
  classifyGpsReceipt,
  clampRecommendedUploadInterval,
  describeUpload,
  distanceMeters,
  headingDelta,
  nextBackoffMs,
  parseRetryAfterMs,
  shouldUpload,
  uploadIntervalMs,
  validateDeviceGpsFix,
  TRAVEL_UPLOAD_INTERVAL_MS,
  type PendingFix,
  type UploadOutcome,
} from './trackingPolicy';

export const BACKGROUND_TRACKING_TASK = 'HOMEEASE_WORKER_BACKGROUND_LOCATION';
const RELIABILITY_ENABLED = process.env.EXPO_PUBLIC_TRACKING_RELIABILITY_ENABLED === 'true';
const OFFLINE_BUFFER = RELIABILITY_ENABLED && process.env.EXPO_PUBLIC_TRACKING_OFFLINE_BUFFER_ENABLED === 'true';
const ACTIVE_BOOKING_KEY = '@homeease/live-tracking/active-booking';
const ACTIVE_DEST_KEY = '@homeease/live-tracking/active-destination';

export interface WorkerLocationFrame {
  latitude: number;
  longitude: number;
  heading: number;
  speed: number;
  accuracy: number;
  timestamp: number;
  locality?: string;
  city?: string;
}

export type TrackingState =
  | 'IDLE'
  | 'STARTING'
  | 'LIVE'
  | 'RETRYING'
  /** GPS fixes are missing, or the server keeps rejecting them: the customer is not seeing the partner. */
  | 'WEAK_GPS'
  | 'PERMISSION_DENIED'
  | 'GPS_DISABLED'
  | 'AUTH_REQUIRED'
  | 'ENDED';

export interface TrackingStatus {
  state: TrackingState;
  bookingId: string | null;
  lastFixAt: number | null;
  lastUploadAt: number | null;
  backgroundEnabled: boolean;
  message?: string;
}

type Destination = { lat?: number; lng?: number; latitude?: number; longitude?: number };

const REJECTED_FIXES_BEFORE_WARNING = 3;
/** Same live window as the server. */
const STALE_FIX_MS = 30_000;
const MAX_WATCHER_RESTARTS_PER_OUTAGE = 5;

/** Safe, non-PII counters for tracking reliability diagnostics (no tokens, PINs, or coordinates). */
export interface WorkerTrackingDiagnostics {
  uploadsAccepted: number;
  uploadRetries: number;
  rateLimitedCount: number;
  rejectedClientFixes: number;
  rejectedServerFixes: number;
  watcherRestarts: number;
  offlineRestores: number;
  lastUploadAckLatencyMs: number | null;
  lastClientSequence: number;
  serverUploadIntervalHintMs: number | null;
}

class WorkerTrackingLifecycleManager {
  private static instance: WorkerTrackingLifecycleManager;
  private rejectedInARow = 0;
  private firstUploadLogged = false;

  private activeBookingId: string | null = null;
  private destination: { lat: number; lng: number } | null = null;
  private foregroundSubscription: Location.LocationSubscription | null = null;
  private gpsWatchdog: ReturnType<typeof setInterval> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryAttempt = 0;
  private uploading = false;
  private readonly buffer = new LatestFixBuffer();
  private lastSent: PendingFix | null = null;
  private lastSentAt: number | null = null;
  private lastAcceptedFix: PendingFix | null = null;
  private lastAcceptedFixAt: number | null = null;
  private clientSequence = 0;
  private serverUploadIntervalHintMs: number | null = null;
  private generation = 0;
  private startedAt: number | null = null;
  private lastWatchRestart: number | null = null;
  private watchRestartCount = 0;
  private recoveringWatch = false;
  private appStateSub: NativeEventSubscription | null = null;
  private trip: TripScope | null = null;
  private stopped = false;
  private diagnostics: WorkerTrackingDiagnostics = {
    uploadsAccepted: 0,
    uploadRetries: 0,
    rateLimitedCount: 0,
    rejectedClientFixes: 0,
    rejectedServerFixes: 0,
    watcherRestarts: 0,
    offlineRestores: 0,
    lastUploadAckLatencyMs: null,
    lastClientSequence: 0,
    serverUploadIntervalHintMs: null,
  };
  private onLocationCallback: ((loc: WorkerLocationFrame) => void) | null = null;
  private readonly statusListeners = new Set<(s: TrackingStatus) => void>();
  private status: TrackingStatus = {
    state: 'IDLE',
    bookingId: null,
    lastFixAt: null,
    lastUploadAt: null,
    backgroundEnabled: false,
  };

  private constructor() {}

  public static getInstance(): WorkerTrackingLifecycleManager {
    if (!WorkerTrackingLifecycleManager.instance) {
      WorkerTrackingLifecycleManager.instance = new WorkerTrackingLifecycleManager();
    }
    return WorkerTrackingLifecycleManager.instance;
  }

  // ───────────────────────── status ─────────────────────────

  public getStatus(): TrackingStatus {
    return this.status;
  }

  /** Safe non-PII tracking counters and latency telemetry for diagnostics. */
  public getDiagnostics(): WorkerTrackingDiagnostics {
    return {
      ...this.diagnostics,
      lastClientSequence: this.clientSequence,
      serverUploadIntervalHintMs: this.serverUploadIntervalHintMs,
    };
  }

  /** Subscribe to tracking status changes (LIVE / RETRYING / PERMISSION_DENIED / ...). Returns an unsubscribe fn. */
  public subscribeStatus(listener: (s: TrackingStatus) => void): () => void {
    this.statusListeners.add(listener);
    listener(this.status);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  private setStatus(patch: Partial<TrackingStatus>) {
    this.status = { ...this.status, ...patch };
    this.statusListeners.forEach((l) => {
      try {
        l(this.status);
      } catch {
        // a broken listener must not break tracking
      }
    });
  }

  public isTrackingActive(bookingId?: string): boolean {
    // Failed GPS permission / disabled hardware means there is NO watcher to reuse.
    // Allow a clean retry after the partner grants permissions or enables location services.
    const active = this.activeBookingId !== null &&
      !(['ENDED', 'IDLE', 'PERMISSION_DENIED', 'GPS_DISABLED', 'AUTH_REQUIRED'] as string[]).includes(this.status.state);
    return bookingId ? active && this.activeBookingId === bookingId : active;
  }

  public getActiveBookingId(): string | null {
    return this.activeBookingId;
  }

  // ───────────────────────── start / stop ─────────────────────────

  /**
   * Starts broadcasting for `bookingId`. Resolves with the resulting status; it never pretends: if permission is
   * denied or GPS is off the status says so (and the server is told) instead of reporting success.
   */
  public async startTravelTracking(
    bookingId: string,
    onLocationUpdate?: (loc: WorkerLocationFrame) => void,
    _legacyOnDistance?: unknown,
    destination?: Destination,
    bookingType?: 'INSTANT' | 'SCHEDULED' | string | null
  ): Promise<TrackingStatus> {
    if (!bookingId) {
      return this.status;
    }
    if (bookingType !== undefined) {
      const normalizedType = String(bookingType || '').trim().toUpperCase();
      if (normalizedType !== 'INSTANT') {
        console.info(
          `[TrackingLifecycleManager] Refused live GPS tracking for non-instant booking ${bookingId} (bookingType=${normalizedType || 'UNKNOWN'}).`
        );
        return {
          ...this.status,
          state: 'IDLE',
          bookingId: null,
          message: 'Live GPS tracking is disabled for scheduled bookings.',
        };
      }
    }
    const lat = destination?.lat ?? destination?.latitude;
    const lng = destination?.lng ?? destination?.longitude;
    const dest =
      typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng)
        ? { lat, lng }
        : null;

    if (this.activeBookingId === bookingId && this.isTrackingActive(bookingId)) {
      if (onLocationUpdate) this.onLocationCallback = onLocationUpdate;
      if (dest) this.destination = dest;
      return this.status;
    }
    if (this.activeBookingId &&
        (this.activeBookingId !== bookingId || !this.isTrackingActive(bookingId))) {
      // Also clean up a failed same-booking GPS session before retrying, otherwise old
      // watchdogs / task state can survive permission-denied and GPS-disabled starts.
      await this.stopTracking(this.activeBookingId, 'STOPPED', false);
    }

    const generation = ++this.generation;
    this.stopped = false;
    this.startedAt = Date.now();
    this.lastWatchRestart = null;
    this.activeBookingId = bookingId;
    this.trip = this.authenticatedTrip(bookingId);
    this.destination = dest;
    this.onLocationCallback = onLocationUpdate || null;
    this.buffer.clear();
    this.lastAcceptedFix = null;
    this.lastAcceptedFixAt = null;
    this.clientSequence = 0;
    this.serverUploadIntervalHintMs = null;
    this.watchRestartCount = 0;
    this.lastSent = null;
    this.lastSentAt = null;
    this.retryAttempt = 0;
    this.rejectedInARow = 0;
    this.firstUploadLogged = false;
    this.diagnostics = {
      uploadsAccepted: 0,
      uploadRetries: 0,
      rateLimitedCount: 0,
      rejectedClientFixes: 0,
      rejectedServerFixes: 0,
      watcherRestarts: 0,
      offlineRestores: 0,
      lastUploadAckLatencyMs: null,
      lastClientSequence: 0,
      serverUploadIntervalHintMs: null,
    };
    this.attachAppStateListener();
    this.setStatus({ state: 'STARTING', bookingId, lastFixAt: null, lastUploadAt: null, message: undefined });
    try {
      await AsyncStorage.setItem(ACTIVE_BOOKING_KEY, bookingId);
      if (dest) {
        await AsyncStorage.setItem(ACTIVE_DEST_KEY, JSON.stringify(dest));
      } else {
        await AsyncStorage.removeItem(ACTIVE_DEST_KEY);
      }
    } catch {
      // persistence is best effort
    }

    // 1. Permission (foreground is required, background is best effort)
    const fg = await Location.requestForegroundPermissionsAsync();
    if (generation !== this.generation) return this.status;
    if (fg.status !== 'granted') {
      if (OFFLINE_BUFFER) await pendingTravelFix.clear();
      if (generation !== this.generation) return this.status;
      this.setStatus({
        state: 'PERMISSION_DENIED',
        message: 'Location permission is off. The customer cannot see you travelling. Allow location in Settings.',
      });
      void workerApiService.reportDeviceStatus(bookingId, 'PERMISSION_DENIED');
      return this.status;
    }

    // 2. GPS hardware switch (re-checked every 10 s by the watchdog)
    await this.checkGpsServices();
    if (generation !== this.generation) return this.status;
    if (OFFLINE_BUFFER && this.status.state !== 'GPS_DISABLED') await this.restorePending(generation);
    if (generation !== this.generation) return this.status;
    this.gpsWatchdog = setInterval(() => void this.checkGpsServices(), 10_000);

    // 3. Foreground watcher
    try {
      await this.installWatcher(generation);
      if (generation !== this.generation) return this.status;
    } catch (e: any) {
      if (generation !== this.generation) return this.status;
      this.setStatus({ state: 'GPS_DISABLED', message: e?.message || 'Could not start GPS.' });
    }

    // 4. Background (Android foreground service with a persistent notification)
    let backgroundEnabled = false;
    try {
      const bg = await Location.requestBackgroundPermissionsAsync();
      if (generation !== this.generation) return this.status;
      if (bg.status === 'granted') {
        const started = await Location.hasStartedLocationUpdatesAsync(BACKGROUND_TRACKING_TASK).catch(() => false);
        if (generation !== this.generation) return this.status;
        if (!started) {
          await Location.startLocationUpdatesAsync(BACKGROUND_TRACKING_TASK, {
            accuracy: Location.Accuracy.High,
            timeInterval: TRAVEL_UPLOAD_INTERVAL_MS,
            distanceInterval: 0,
            showsBackgroundLocationIndicator: true,
            pausesUpdatesAutomatically: false,
            foregroundService: {
              notificationTitle: 'HomeEase Partner - on the way',
              notificationBody: 'Sharing your live location with the customer until you arrive.',
              notificationColor: '#2563EB',
            },
          });
        }
        backgroundEnabled = true;
      }
    } catch (e: any) {
      console.warn('[TrackingLifecycle] background location not started:', e?.message);
    }
    if (generation !== this.generation) {
      if (!this.activeBookingId && backgroundEnabled) {
        await Location.stopLocationUpdatesAsync(BACKGROUND_TRACKING_TASK).catch(() => {});
      }
      return this.status;
    }
    this.setStatus({ backgroundEnabled });
    return this.status;
  }

  /**
   * Stops broadcasting. `notifyServer` tells the tracking service to close the session; pass false when the server
   * already ended it (arrived / cancelled) or when switching bookings.
   */
  public async stopTracking(bookingId?: string, reason: string = 'STOPPED', notifyServer = true): Promise<void> {
    if (bookingId && this.activeBookingId && this.activeBookingId !== bookingId) {
      return;
    }
    const currentId = this.activeBookingId;
    const generation = ++this.generation;
    this.stopped = true;
    this.startedAt = null;
    this.trip = null;
    this.activeBookingId = null;
    this.destination = null;
    this.onLocationCallback = null;
    this.buffer.clear();
    this.lastAcceptedFix = null;
    this.lastAcceptedFixAt = null;
    this.clientSequence = 0;
    this.serverUploadIntervalHintMs = null;
    this.watchRestartCount = 0;
    this.detachAppStateListener();
    this.clearRetryTimer();
    if (this.gpsWatchdog) clearInterval(this.gpsWatchdog);
    this.gpsWatchdog = null;
    try {
      this.foregroundSubscription?.remove();
    } catch {
      // ignore
    }
    this.foregroundSubscription = null;
    if (OFFLINE_BUFFER) await pendingTravelFix.clear();
    if (generation !== this.generation) return;
    try {
      if (await Location.hasStartedLocationUpdatesAsync(BACKGROUND_TRACKING_TASK) && generation === this.generation) {
        await Location.stopLocationUpdatesAsync(BACKGROUND_TRACKING_TASK);
      }
    } catch {
      // ignore
    }
    if (generation !== this.generation) return;
    try {
      await AsyncStorage.removeItem(ACTIVE_BOOKING_KEY);
      await AsyncStorage.removeItem(ACTIVE_DEST_KEY);
    } catch {
      // ignore
    }
    if (generation !== this.generation) return;
    this.setStatus({ state: 'ENDED', bookingId: currentId, message: undefined });
    if (currentId && notifyServer) {
      void workerApiService.stopTrackingSession(currentId, reason);
    }
  }

  public stopAll(): void {
    void this.stopTracking(undefined, 'STOPPED');
  }

  // ───────────────────────── fixes & uploads ─────────────────────────

  /** Background task entry point (may run after the OS restarted the JS runtime). */
  public async handleBackgroundGpsPoint(location: any): Promise<void> {
    if (!location?.coords || this.stopped) return;
    const generation = this.generation;

    // Android may re-create the JS runtime to deliver a headless location task.
    // The API singleton then starts with no signed JWT even though the partner's
    // session was saved on login. Recover the genuine stored JWT before GPS upload.
    try {
      if (!apiClient.hasSignedSession()) {
        const session = await storageService.loadAuthSession();
        if (this.stopped || generation !== this.generation) return;
        if (!isJwtToken(session.token)) {
          this.setStatus({ state: 'AUTH_REQUIRED', message: 'Sign in again to resume location sharing.' });
          void this.stopTracking(undefined, 'AUTH_REQUIRED', false);
          return;
        }
        apiClient.setAuthToken(session.token!.trim());
        if (session.userId) apiClient.setUserId(session.userId);
      }

      if (!this.activeBookingId) {
        try {
          const restored = await AsyncStorage.getItem(ACTIVE_BOOKING_KEY);
          if (generation !== this.generation || this.stopped) return;
          if (restored && !this.activeBookingId) {
            this.activeBookingId = restored;
            this.trip = this.authenticatedTrip(restored);
            this.startedAt = Date.now();
            this.setStatus({ state: 'STARTING', bookingId: restored });
            if (OFFLINE_BUFFER) await this.restorePending(generation, location.timestamp);
          }
        } catch {
          // ignore
        }
      }

      if (generation !== this.generation || this.stopped) return;
      if (!this.destination) {
        try {
          const rawDest = await AsyncStorage.getItem(ACTIVE_DEST_KEY);
          if (generation !== this.generation) return;
          if (rawDest) {
            const parsed = JSON.parse(rawDest);
            if (typeof parsed?.lat === 'number' && typeof parsed?.lng === 'number') {
              this.destination = { lat: parsed.lat, lng: parsed.lng };
            }
          }
        } catch {
          // ignore
        }
      }

      if (generation !== this.generation || this.stopped) return;
      await this.handleGpsFix(location.coords, RELIABILITY_ENABLED ? location.timestamp : location.timestamp || Date.now());
    } catch (e: any) {
      console.warn('[TrackingLifecycle] background fix handling failed:', e?.message || e);
    }
  }

  private authenticatedTrip(bookingId: string): TripScope | null {
    if (!OFFLINE_BUFFER || !apiClient.hasSignedSession()) return null;
    const userId = apiClient.getUserId();
    return userId ? { bookingId, userId } : null;
  }

  private attachAppStateListener(): void {
    this.detachAppStateListener();
    if (!RELIABILITY_ENABLED || typeof AppState?.addEventListener !== 'function') return;
    this.appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active' || this.stopped || !this.activeBookingId) return;
      void this.checkGpsServices();
      if (this.buffer.peek() && !this.retryTimer) {
        void this.flush();
      }
    });
  }

  private detachAppStateListener(): void {
    try {
      this.appStateSub?.remove();
    } catch {
      // ignore
    }
    this.appStateSub = null;
  }

  private async restorePending(generation: number, incoming?: number): Promise<void> {
    const trip = this.trip;
    if (!trip) return;
    const fix = await pendingTravelFix.restore(trip);
    if (generation !== this.generation || !fix || this.trip !== trip) return;
    if (incoming !== undefined && isFreshDeviceFix(incoming, fix.timestamp, Date.now())) return;
    this.lastAcceptedFix = fix;
    this.lastAcceptedFixAt = fix.timestamp;
    if (typeof fix.clientSequence === 'number' && fix.clientSequence > this.clientSequence) {
      this.clientSequence = fix.clientSequence;
    }
    this.diagnostics.offlineRestores += 1;
    this.buffer.offer(fix);
    await this.flush();
  }

  private async installWatcher(generation: number): Promise<void> {
    const watcher = await Location.watchPositionAsync(
      { accuracy: Location.Accuracy.High, timeInterval: 1_000, distanceInterval: 0 },
      (loc) => {
        if (generation === this.generation) void this.handleGpsFix(loc.coords, loc.timestamp);
      }
    );
    if (generation !== this.generation) {
      watcher.remove();
      return;
    }
    this.foregroundSubscription?.remove();
    this.foregroundSubscription = watcher;
  }

  /** Accepts a device fix, notifies the screen, and uploads it when the adaptive policy says so. */
  public async handleGpsFix(
    coords: {
      latitude: number;
      longitude: number;
      heading?: number | null;
      speed?: number | null;
      accuracy?: number | null;
    },
    timestamp: number
  ): Promise<void> {
    const bookingId = this.activeBookingId;
    if (!bookingId || !coords || !Number.isFinite(coords.latitude) || !Number.isFinite(coords.longitude)) return;

    const normalizedFix: PendingFix = {
      latitude: coords.latitude,
      longitude: coords.longitude,
      heading: typeof coords.heading === 'number' && coords.heading >= 0 ? coords.heading : null,
      speed: typeof coords.speed === 'number' && coords.speed >= 0 ? coords.speed : null,
      accuracy: typeof coords.accuracy === 'number' && coords.accuracy >= 0 ? coords.accuracy : null,
      timestamp: RELIABILITY_ENABLED ? Math.trunc(timestamp) : Number.isFinite(timestamp) ? timestamp : Date.now(),
    };

    if (RELIABILITY_ENABLED) {
      const check = validateDeviceGpsFix(normalizedFix, this.lastAcceptedFix, Date.now());
      if (!check.valid) {
        this.diagnostics.rejectedClientFixes += 1;
        if (check.reason === 'ACCURACY_TOO_LOW' && ++this.rejectedInARow >= REJECTED_FIXES_BEFORE_WARNING) {
          this.setStatus({
            state: 'WEAK_GPS',
            message: 'Weak GPS signal: accuracy is worse than 50 m. Move to open sky.',
          });
        }
        return;
      }
      // The server remembers the previous sequence even after a successful upload
      // has cleared SecureStore. A strictly newer device fix must survive process restart.
      this.clientSequence = Math.max(this.clientSequence + 1, normalizedFix.timestamp);
      this.lastAcceptedFix = normalizedFix;
      this.lastAcceptedFixAt = normalizedFix.timestamp;
      this.watchRestartCount = 0;
    }

    const fix: PendingFix = {
      ...normalizedFix,
      ...(RELIABILITY_ENABLED ? { clientSequence: this.clientSequence } : {}),
    };
    this.setStatus({ lastFixAt: fix.timestamp });

    if (this.onLocationCallback) {
      try {
        this.onLocationCallback({
          latitude: fix.latitude,
          longitude: fix.longitude,
          heading: fix.heading ?? 0,
          speed: fix.speed ?? 0,
          accuracy: fix.accuracy ?? 0,
          timestamp: fix.timestamp,
        });
      } catch {
        // ignore screen errors
      }
    }

    const toDest = this.destination
      ? distanceMeters(fix.latitude, fix.longitude, this.destination.lat, this.destination.lng)
      : null;
    const baseInterval = uploadIntervalMs(toDest);
    const effectiveInterval = RELIABILITY_ENABLED
      ? clampRecommendedUploadInterval(this.serverUploadIntervalHintMs, baseInterval)
      : baseInterval;
    const moved = this.lastSent
      ? distanceMeters(this.lastSent.latitude, this.lastSent.longitude, fix.latitude, fix.longitude)
      : Number.POSITIVE_INFINITY;
    const due = shouldUpload({
      nowMs: Date.now(),
      lastSentAtMs: this.lastSentAt,
      intervalMs: effectiveInterval,
      movedMeters: moved,
      // A standing phone's compass heading wanders; only a moving partner can be turning a corner.
      headingChangeDeg: (fix.speed ?? 0) >= 0.5 ? headingDelta(this.lastSent?.heading, fix.heading) : 0,
    });
    // While a retry is pending, always keep the newest position so the retry sends where the partner is now.
    if (!this.retryTimer && !due) return;
    const generation = this.generation;
    this.buffer.offer(fix);
    if (OFFLINE_BUFFER && this.trip) {
      if (this.authenticatedTrip(bookingId)?.userId !== this.trip.userId) {
        await this.stopTracking(bookingId, 'STOPPED', false);
        return;
      }
      await pendingTravelFix.save(this.trip, fix);
      if (generation !== this.generation) return;
    }
    if (!this.retryTimer) await this.flush();
  }

  private clearRetryTimer(): void {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private async flush(): Promise<void> {
    const bookingId = this.activeBookingId;
    if (!bookingId || this.uploading) return;
    const fix = this.buffer.take(Date.now());
    if (!fix) {
      this.clearRetryTimer();
      return;
    }

    const generation = this.generation;
    const trip = this.trip;
    if (OFFLINE_BUFFER && trip && this.authenticatedTrip(bookingId)?.userId !== trip.userId) {
      await this.stopTracking(bookingId, 'STOPPED', false);
      return;
    }
    if (RELIABILITY_ENABLED && !isFreshDeviceFix(fix.timestamp, null, Date.now())) {
      if (trip) await pendingTravelFix.acknowledge(trip, fix.timestamp);
      return;
    }
    this.uploading = true;
    // Throttle from the moment of sending, so fixes arriving while this request is in flight do not queue a burst.
    const sentAt = Date.now();
    this.lastSentAt = sentAt;
    let outcome: UploadOutcome = 'RETRY';
    let status: number | null = null;
    let serverError: string | undefined;
    let retryAfterSeconds: number | undefined;
    let responseData: any = null;
    try {
      const res = await workerApiService.publishLiveLocation(
        bookingId,
        fix.latitude,
        fix.longitude,
        fix.heading,
        fix.speed,
        fix.accuracy,
        fix.timestamp,
        RELIABILITY_ENABLED ? fix.clientSequence : undefined
      );
      status = res.status;
      responseData = res.data;
      retryAfterSeconds = res.retryAfterSeconds;
      serverError = res.data?.message || res.data?.error;
      outcome = classifyGpsReceipt(res.status, res.data, bookingId, fix, RELIABILITY_ENABLED);
      if (generation === this.generation && trip && (outcome === 'OK' || outcome === 'DROP_FRAME')) {
        await pendingTravelFix.acknowledge(trip, fix.timestamp);
      }
    } catch (err: any) {
      console.warn('[TrackingLifecycle] upload exception; preserving latest fix for retry:', err?.message || err);
      outcome = 'RETRY';
    } finally {
      this.uploading = false;
    }

    if (generation !== this.generation) {
      if (this.buffer.peek() && !this.retryTimer) void this.flush();
      return;
    }
    // Log the first result of a trip and every failure: status and cause only, never the token or coordinates.
    const result = describeUpload(
      outcome === 'DROP_FRAME' ? 422 : outcome === 'RETRY' && status && status < 300 ? 503 : status,
      serverError,
    );
    if (!this.firstUploadLogged) {
      this.firstUploadLogged = true;
      console.log(`[TrackingLifecycle] first GPS upload: HTTP ${status ?? 'none'} (${result.cause})`);
    } else if (result.cause !== 'OK') {
      console.warn(`[TrackingLifecycle] GPS upload failed: HTTP ${status ?? 'none'} (${result.cause})`);
    }

    // If tracking stopped or switched bookings while the HTTP request was in flight, do not mutate state or spin timers.
    if (this.activeBookingId !== bookingId) {
      return;
    }

    switch (outcome) {
      case 'OK': {
        this.clearRetryTimer();
        this.retryAttempt = 0;
        this.rejectedInARow = 0;
        this.lastSent = fix;
        this.diagnostics.uploadsAccepted += 1;
        this.diagnostics.lastUploadAckLatencyMs = Math.max(0, Date.now() - sentAt);
        const hint = responseData?.data?.recommendedUploadIntervalMs ?? responseData?.recommendedUploadIntervalMs;
        if (typeof hint === 'number' && Number.isFinite(hint)) {
          this.serverUploadIntervalHintMs = clampRecommendedUploadInterval(hint, TRAVEL_UPLOAD_INTERVAL_MS);
        }
        this.setStatus({ state: 'LIVE', lastUploadAt: Date.now(), message: undefined });
        if (this.buffer.peek()) {
          void this.flush();
        }
        return;
      }
      case 'DROP_FRAME':
        this.clearRetryTimer();
        this.retryAttempt = 0;
        this.diagnostics.rejectedServerFixes += 1;
        // One bad fix is normal; a run of them means the customer is seeing nothing, so say so.
        if (++this.rejectedInARow >= REJECTED_FIXES_BEFORE_WARNING) {
          this.setStatus({ state: 'WEAK_GPS', message: result.message });
        }
        if (this.buffer.peek()) {
          void this.flush();
        }
        return;
      case 'AUTH_REQUIRED':
        this.clearRetryTimer();
        await this.stopTracking(bookingId, 'STOPPED', false);
        this.setStatus({
          state: 'AUTH_REQUIRED',
          message: 'Your session has expired. Sign in again to keep sharing your location.',
        });
        return;
      case 'STOP_TRACKING':
        // arrived, cancelled, or this partner is no longer assigned: the server already closed the session
        this.clearRetryTimer();
        await this.stopTracking(bookingId, 'STOPPED', false);
        // Say why: a silent stop leaves the partner believing the customer can still see them.
        this.setStatus({ state: 'ENDED', message: result.message });
        return;
      default: {
        // RETRY: keep the newest fix (a newer one may replace it meanwhile) and back off
        this.buffer.offer(fix);
        this.clearRetryTimer();
        this.diagnostics.uploadRetries += 1;
        if (status === 429) this.diagnostics.rateLimitedCount += 1;
        const attempt = this.retryAttempt++;
        const wait = RELIABILITY_ENABLED
          ? parseRetryAfterMs(retryAfterSeconds, attempt)
          : nextBackoffMs(attempt);
        this.setStatus({
          state: 'RETRYING',
          message: status === 429
            ? 'Too many location requests. Retrying shortly...'
            : 'GPS PAUSED - Retrying delivery...',
        });
        this.retryTimer = setTimeout(() => {
          this.retryTimer = null;
          void this.flush();
        }, wait);
      }
    }
  }

  private async checkGpsServices(): Promise<void> {
    const bookingId = this.activeBookingId;
    const generation = this.generation;
    if (!bookingId) return;
    let enabled = true;
    try {
      enabled = await Location.hasServicesEnabledAsync();
    } catch {
      enabled = true; // unknown: do not claim it is off
    }
    if (bookingId !== this.activeBookingId || generation !== this.generation) return;
    if (!enabled && this.status.state !== 'GPS_DISABLED') {
      this.setStatus({
        state: 'GPS_DISABLED',
        message: 'GPS is switched off. Turn on Location so the customer can see you.',
      });
      void workerApiService.reportDeviceStatus(bookingId, 'GPS_DISABLED');
    } else if (enabled && this.status.state === 'GPS_DISABLED') {
      this.setStatus({ state: 'STARTING', message: undefined });
      void workerApiService.reportDeviceStatus(bookingId, 'OK');
    } else if (RELIABILITY_ENABLED && enabled &&
        missingDeviceFix(Date.now(), this.startedAt, this.status.lastFixAt, MISSING_FIX_RECOVERY_MS) &&
        !this.recoveringWatch &&
        this.watchRestartCount < MAX_WATCHER_RESTARTS_PER_OUTAGE &&
        (this.lastWatchRestart === null ||
          Date.now() - this.lastWatchRestart >= Math.min(30_000, MISSING_FIX_RECOVERY_MS * (this.watchRestartCount + 1)))) {
      this.lastWatchRestart = Date.now();
      this.watchRestartCount += 1;
      this.diagnostics.watcherRestarts += 1;
      this.recoveringWatch = true;
      if (this.status.state !== 'RETRYING') {
        this.setStatus({ state: 'WEAK_GPS', message: 'No recent GPS position. Reconnecting to location services…' });
      }
      try {
        await this.installWatcher(this.generation);
      } catch {
        // A later watchdog tick retries while the same journey is active.
      } finally {
        this.recoveringWatch = false;
      }
    } else if (
      this.status.state === 'LIVE' &&
      this.status.lastFixAt !== null &&
      Date.now() - this.status.lastFixAt > STALE_FIX_MS
    ) {
      this.setStatus({
        state: 'WEAK_GPS',
        message: 'No new GPS position for 30 seconds. Move to open sky and keep Location switched on.',
      });
    }
  }
}

export const workerTrackingLifecycle = WorkerTrackingLifecycleManager.getInstance();

// ─── Background location task (must be defined at module load, outside any component) ───
try {
  if (!TaskManager.isTaskDefined(BACKGROUND_TRACKING_TASK)) {
    TaskManager.defineTask(BACKGROUND_TRACKING_TASK, async ({ data, error }) => {
      if (error) {
        console.warn('[BackgroundTask] Location error:', error.message);
        return;
      }
      const locations = (data as { locations?: Location.LocationObject[] } | undefined)?.locations;
      if (locations && locations.length > 0) {
        await workerTrackingLifecycle.handleBackgroundGpsPoint(locations[locations.length - 1]);
      }
    });
  }
} catch (taskDefErr: any) {
  console.warn('[BackgroundTask] defineTask notice:', taskDefErr?.message);
}

export default workerTrackingLifecycle;
