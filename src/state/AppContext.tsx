import React, { createContext, useContext, useState, useEffect } from 'react';
import {
  WorkerProfile,
  ServiceCategory,
  SubService,
  DocumentItem,
  Job,
  JobStatus,
  BankDetails,
  AppSettings,
  NotificationItem,
  DateAvailabilityRecord,
  DateSlotWindow,
  DaySchedule,
  TimeOffItem,
  WorkerScheduleSlot,
  WorkerTodaySchedule,
} from '../types';
import type { EarningPeriodData } from '../mock/earnings';
import type { WalletState } from '../mock/wallet';
import type { RatingOverview } from '../mock/reviews';
import { fcmService } from '../services/fcmService';
import {
  workerApiService,
  classifyBookingRequestError,
  type BookingRequestsApiError,
} from '../api/workerApiService';
import { apiClient, isJwtToken } from '../api/client';
import { storageService } from '../services/storageService';
import { alertFeedbackService } from '../services/alertFeedbackService';
import { resolveBookingUuid } from '../utils/uuid';
import { mapBackendBookingToJob, isJobOfferExpired } from '../utils/bookingMapper';
import { hasScheduleOverlapWithBuffer } from '../utils/schedule';
import { locationService, LocationData, GpsStatus } from '../services/locationService';
import { workerTrackingLifecycle } from '../services/TrackingLifecycleManager';
import { webSocketService } from '../services/webSocketService';
import { useWorkerStore } from '../store/useWorkerStore';
import {
  hasLocationRequirement,
  parseNotEligibleError,
  type WorkerEligibility,
} from '../services/workerEligibility';
import { clearReasonMessage, reconcileActiveJob } from '../services/jobReconcile';
import { Alert, AppState, Linking } from 'react-native';
import { router } from 'expo-router';

interface AppContextType {
  // Auth & Session
  isAuthenticated: boolean;
  setIsAuthenticated: (val: boolean) => void;
  worker: WorkerProfile;
  fetchWorkerProfile: () => Promise<any>;
  updateWorkerProfile: (updates: Partial<WorkerProfile>) => void;
  logout: () => void;

  // Services & Availability
  services: ServiceCategory[];
  servicesLoading: boolean;
  servicesError: string | null;
  refreshServicesCatalog: () => Promise<void>;
  workingPincodes: string[];
  updateWorkingPincodes: (pincodes: string[]) => Promise<boolean>;
  toggleServiceSelection: (serviceId: string) => void;
  updateAvailability: (availability: WorkerProfile['availability']) => void;
  toggleOnlineStatus: (explicitNext?: boolean) => Promise<void> | void;
  /**
   * The backend's verdict on whether this partner can receive bookings and exactly what is missing. null = not known
   * yet or the backend is unreachable: the UI must not show "Online" in that case.
   */
  eligibility: WorkerEligibility | null;
  refreshEligibility: () => Promise<void>;
  weeklySchedule: DaySchedule[];
  dateAvailability: Record<string, DateAvailabilityRecord>;
  /** Set when the last refresh of working hours / blocked dates FAILED (as opposed to nothing being configured). */
  availabilityError: string | null;
  /** Set when the last refresh of bookings and slots FAILED (as opposed to nothing being scheduled). */
  slotsError: string | null;
  timeOffList: TimeOffItem[];
  todaySchedule: WorkerTodaySchedule | null;
  upcomingSchedule: WorkerScheduleSlot[];
  allScheduleSlots: WorkerScheduleSlot[];
  fetchAvailabilityData: () => Promise<void>;
  saveWeeklySchedule: (schedule: DaySchedule[]) => Promise<boolean>;
  saveDateAvailability: (date: string, slots: DateSlotWindow[], serviceId?: string | null) => Promise<boolean>;
  addWorkerTimeOff: (startDate: string, endDate: string, reason?: string) => Promise<boolean>;
  deleteWorkerTimeOff: (id: string) => Promise<boolean>;
  fetchSchedules: () => Promise<void>;
  fetchAllScheduleSlots: () => Promise<void>;
  updateSlotStatus: (bookingId: string, status: string) => Promise<void>;
  setSlotAvailability: (bookingId: string, isAvailable: boolean) => void;

  // Documents & KYC
  documents: DocumentItem[];
  uploadDocument: (docId: string, fileName: string, fileUri?: string) => void;
  submitKycRegistration: (data: any) => Promise<any>;

  // Bank Details
  bankDetails: BankDetails;
  updateBankDetails: (details: BankDetails) => void;

  // Jobs
  jobRequests: Job[];
  jobRequestsLoading: boolean;
  jobRequestsError: BookingRequestsApiError | null;
  activeJob: Job | null;
  completedJobs: Job[];
  fetchJobRequests: () => Promise<void>;
  acceptJob: (jobId: string) => Promise<void> | void;
  rejectJob: (jobId: string, reason?: string) => Promise<void> | void;
  /** Rejects (with the server's message) when the backend refuses, e.g. arrival from too far away. */
  updateJobStatus: (status: JobStatus) => Promise<void>;
  verifyJobPin: (jobId: string, pinCode: string) => Promise<{ success: boolean; message: string; errorCode?: string; data?: any }>;
  addSubServiceToJob: (jobId: string, subServiceId: string, quantity: number) => Promise<{ success: boolean; message: string }>;
  requestBookingExtension: (
    bookingId: string,
    additionalMinutes: number,
    reason?: string
  ) => Promise<{ success: boolean; message: string; extension?: any; isConflict?: boolean }>;
  refreshActiveBookingExtensions: (bookingId: string) => Promise<void>;
  workerLocation: { lat: number; lng: number };
  locationData: LocationData;
  gpsStatus: GpsStatus;
  refreshLocation: () => Promise<void>;
  dashboardMetrics: {
    todayJobs: number;
    todayEarnings: number;
    completedJobs: number;
    pendingRequests: number;
    activeJobs: number;
    averageRating: number;
  };
  completeActiveJob: (completionData: {
    beforeImageUri?: string;
    afterImageUri?: string;
    customerSignatureUri?: string;
    notes?: string;
  }) => Promise<void> | void;
  setActiveJobDirectly: (job: Job | null) => void;

  // Earnings & Wallet
  earnings: {
    daily: EarningPeriodData;
    weekly: EarningPeriodData;
    monthly: EarningPeriodData;
  };
  wallet: WalletState;
  fetchEarningsOverview: () => Promise<any>;
  withdrawFromWallet: (amount: number) => { success: boolean; message: string };

  // Reviews
  reviewsOverview: RatingOverview;

  // Notifications
  notifications: NotificationItem[];
  unreadNotificationsCount: number;
  markNotificationAsRead: (id: string) => void;
  markAllNotificationsAsRead: () => void;
  addNotification: (notification: Omit<NotificationItem, 'id' | 'timestamp' | 'isRead'>) => void;

  // Settings
  settings: AppSettings;
  updateSettings: (updates: Partial<AppSettings>) => void;

  // In-app alert banner
  activeBannerAlert: string | null;
  dismissBannerAlert: () => void;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

const INITIAL_WORKER_PROFILE: WorkerProfile = {
  id: '',
  userId: '',
  name: '',
  phone: '',
  countryCode: '+91',
  email: '',
  role: 'WORKER',
  address: '',
  panNumber: '',
  photoUri: '',
  gender: 'Male',
  dob: '',
  rating: 0,
  totalReviews: 0,
  completedJobsCount: 0,
  isKycVerified: false,
  isVerified: false,
  selectedServices: [],
  subServiceIds: [],
  experienceYears: 0,
  languages: [],
  bio: '',
  availability: {
    days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    startHour: '08:00 AM',
    endHour: '08:00 PM',
    isOnline: false,
  },
  workingPincodes: [],
};

const INITIAL_DOCUMENTS: DocumentItem[] = [
  {
    id: 'doc_pan',
    title: 'PAN Card',
    type: 'pan',
    status: 'not_uploaded',
    required: true,
    description: 'Mandatory for tax & payout verification',
  },
  {
    id: 'doc_aadhaar',
    title: 'Aadhaar Card',
    type: 'aadhaar',
    status: 'not_uploaded',
    required: true,
    description: 'Identity & address verification proof',
  },
  {
    id: 'doc_cert',
    title: 'Trade Skill Certificate',
    type: 'certificate',
    status: 'not_uploaded',
    required: false,
    description: 'Optional certification to boost booking rank',
  },
];

const INITIAL_BANK_DETAILS: BankDetails = {
  accountHolderName: '',
  accountNumber: '',
  ifscCode: '',
  bankName: '',
  isVerified: false,
};

const INITIAL_EARNINGS: {
  daily: EarningPeriodData;
  weekly: EarningPeriodData;
  monthly: EarningPeriodData;
} = {
  daily: { totalGross: 0, commission: 0, netPayout: 0, incentives: 0, completedJobs: 0, onlineHours: 0, chartBars: [], breakdown: [], recentOrders: [] },
  weekly: { totalGross: 0, commission: 0, netPayout: 0, incentives: 0, completedJobs: 0, onlineHours: 0, chartBars: [], breakdown: [], recentOrders: [] },
  monthly: { totalGross: 0, commission: 0, netPayout: 0, incentives: 0, completedJobs: 0, onlineHours: 0, chartBars: [], breakdown: [], recentOrders: [] },
};

const INITIAL_WALLET: WalletState = {
  availableBalance: 0,
  withdrawnAmount: 0,
  pendingAmount: 0,
  currency: '₹',
  transactions: [],
};

const INITIAL_REVIEWS: RatingOverview = {
  overallRating: 0,
  totalReviews: 0,
  starDistribution: [
    { stars: 5, count: 0, percentage: 0 },
    { stars: 4, count: 0, percentage: 0 },
    { stars: 3, count: 0, percentage: 0 },
    { stars: 2, count: 0, percentage: 0 },
    { stars: 1, count: 0, percentage: 0 },
  ],
  badges: [],
  reviews: [],
};

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Session State (real JWT required; never start authenticated or online with mock IDs)
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [worker, setWorker] = useState<WorkerProfile>(INITIAL_WORKER_PROFILE);
  const [workingPincodes, setWorkingPincodes] = useState<string[]>([]);

  // Services & Documents
  const [services, setServices] = useState<ServiceCategory[]>([]);
  const [servicesLoading, setServicesLoading] = useState<boolean>(true);
  const [servicesError, setServicesError] = useState<string | null>(null);
  const [documents, setDocuments] = useState<DocumentItem[]>(INITIAL_DOCUMENTS);
  const [bankDetails, setBankDetails] = useState<BankDetails>(INITIAL_BANK_DETAILS);

  // Jobs State (Live from backend, purged mock data)
  const [jobRequests, setJobRequests] = useState<Job[]>([]);
  const [jobRequestsLoading, setJobRequestsLoading] = useState<boolean>(false);
  const [jobRequestsError, setJobRequestsError] = useState<BookingRequestsApiError | null>(null);
  const [activeJob, setActiveJob] = useState<Job | null>(null);
  const [completedJobs, setCompletedJobs] = useState<Job[]>([]);
  const primaryZoneRef = React.useRef<string | undefined>(undefined);

  useEffect(() => {
    primaryZoneRef.current = workingPincodes[0] || worker.workingPincodes?.[0] || undefined;
  }, [workingPincodes, worker.workingPincodes]);

  // Bookings this worker is accepting or has accepted. A poll or push that was already in
  // flight can still list one, and offering it again leads to a rejected second accept.
  const claimedBookingIdsRef = React.useRef(new Set<string>());
  const alertedDispatchIdsRef = React.useRef(new Set<string>());

  // Bidirectional sync with useWorkerStore for unified Expo Router state
  useEffect(() => {
    useWorkerStore.getState().setActiveJob(activeJob);
  }, [activeJob]);

  useEffect(() => {
    useWorkerStore.getState().setJobRequests(jobRequests);
  }, [jobRequests]);

  useEffect(() => {
    useWorkerStore.getState().setCompletedJobs(completedJobs);
  }, [completedJobs]);

  useEffect(() => {
    useWorkerStore.getState().setWorker(worker);
  }, [worker]);

  // Financials & Notifications (Purged fake mock numbers)
  const [earnings, setEarnings] = useState(INITIAL_EARNINGS);
  const [wallet, setWallet] = useState<WalletState>(INITIAL_WALLET);
  const [reviewsOverview] = useState<RatingOverview>(INITIAL_REVIEWS);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [activeBannerAlert, setActiveBannerAlert] = useState<string | null>(null);

  // Live Location & GPS (empty until a genuine device fix arrives)
  const [locationData, setLocationData] = useState<LocationData>({
    latitude: 0,
    longitude: 0,
    locality: '',
    city: '',
    fullAddress: '',
  });
  const [gpsStatus, setGpsStatus] = useState<GpsStatus>('offline');

  // The backend decides whether this partner is online and ready. Nothing cached on the phone is authoritative.
  const [eligibility, setEligibility] = useState<WorkerEligibility | null>(null);
  const refreshEligibility = async () => {
    try {
      // null when the answer is missing or malformed: shown as "checking", never as online.
      setEligibility(await workerApiService.getEligibility());
    } catch (err: any) {
      console.warn('[AppContext] eligibility check failed:', err?.message);
      setEligibility(null);
    }
  };
  useEffect(() => {
    if (!isAuthenticated) {
      setEligibility(null);
      return;
    }
    void refreshEligibility();
    // Presence is a 30 s-class heartbeat: re-ask at the same pace, and whenever the online flag changes.
    const timer = setInterval(() => void refreshEligibility(), 30_000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, worker.userId, worker.availability.isOnline]);

  // Keep the current-booking screen honest with the backend. The server moves bookings on by itself (it auto-marks
  // arrival at the address, releases a partner whose GPS went dark, the customer can cancel); without this the screen
  // keeps showing a stale "Travelling" / "I Have Arrived" for a booking that has moved on or is no longer theirs.
  const reconcileMissesRef = React.useRef(0);
  useEffect(() => {
    if (!isAuthenticated || !activeJob) {
      reconcileMissesRef.current = 0;
      return;
    }
    const bookingId = resolveBookingUuid(activeJob.bookingId, activeJob.id);
    let stopped = false;

    const check = async () => {
      let rows: any[] | null = null;
      try {
        rows = await workerApiService.getWorkerJobsStrict();
      } catch {
        rows = null; // could not ask: nothing changes
      }
      if (stopped) return;
      const row = rows?.find((b: any) => resolveBookingUuid(b?.bookingId, b?.id) === bookingId);
      const { action, misses } = reconcileActiveJob({
        localStatus: activeJob.status,
        row,
        verified: rows !== null,
        missesSoFar: reconcileMissesRef.current,
      });
      reconcileMissesRef.current = misses;

      if (action.kind === 'ADVANCE') {
        if (action.status !== 'travelling') {
          void workerTrackingLifecycle.stopTracking(bookingId, 'ARRIVED', false).catch(() => {});
        }
        const mappedRow = row ? mapBackendBookingToJob(row) : null;
        const isScheduledActive =
          activeJob.bookingType === 'SCHEDULED' ||
          String(activeJob.bookingType || mappedRow?.bookingType || '').trim().toUpperCase() === 'SCHEDULED' ||
          (!activeJob.bookingType && Boolean(activeJob.scheduledAt));
        if (isScheduledActive && action.status === 'travelling') {
          void workerTrackingLifecycle.stopTracking(resolveBookingUuid(activeJob.bookingId, activeJob.id), 'STOPPED', false);
          return;
        }
        const advanced: Job = {
          ...activeJob,
          ...(mappedRow
            ? {
                confirmedDurationMinutes: mappedRow.confirmedDurationMinutes ?? activeJob.confirmedDurationMinutes,
                extendedDurationMinutes: mappedRow.extendedDurationMinutes ?? activeJob.extendedDurationMinutes,
                estimatedDuration: mappedRow.estimatedDuration || activeJob.estimatedDuration,
                expectedCompletionAt: mappedRow.expectedCompletionAt ?? activeJob.expectedCompletionAt,
                scheduledEndAt: mappedRow.scheduledEndAt ?? activeJob.scheduledEndAt,
                netPayout: mappedRow.netPayout ?? activeJob.netPayout,
                totalAmount: mappedRow.totalAmount ?? activeJob.totalAmount,
                pendingExtension: mappedRow.pendingExtension ?? null,
                extensions: mappedRow.extensions ?? activeJob.extensions,
              }
            : {}),
          status: action.status,
        };
        setActiveJob(advanced);
        void storageService.saveActiveJob(advanced);
      } else if (action.kind === 'KEEP' && row) {
        const mappedRow = mapBackendBookingToJob(row);
        const changed =
          mappedRow.extendedDurationMinutes !== activeJob.extendedDurationMinutes ||
          mappedRow.expectedCompletionAt !== activeJob.expectedCompletionAt ||
          mappedRow.netPayout !== activeJob.netPayout ||
          mappedRow.pendingExtension?.extensionId !== activeJob.pendingExtension?.extensionId ||
          mappedRow.pendingExtension?.status !== activeJob.pendingExtension?.status;
        if (changed) {
          const synced: Job = {
            ...activeJob,
            confirmedDurationMinutes: mappedRow.confirmedDurationMinutes ?? activeJob.confirmedDurationMinutes,
            extendedDurationMinutes: mappedRow.extendedDurationMinutes ?? activeJob.extendedDurationMinutes,
            estimatedDuration: mappedRow.estimatedDuration || activeJob.estimatedDuration,
            expectedCompletionAt: mappedRow.expectedCompletionAt ?? activeJob.expectedCompletionAt,
            scheduledEndAt: mappedRow.scheduledEndAt ?? activeJob.scheduledEndAt,
            netPayout: mappedRow.netPayout ?? activeJob.netPayout,
            totalAmount: mappedRow.totalAmount ?? activeJob.totalAmount,
            pendingExtension: mappedRow.pendingExtension ?? null,
            extensions: mappedRow.extensions ?? activeJob.extensions,
          };
          setActiveJob(synced);
          void storageService.saveActiveJob(synced);
        }
      } else if (action.kind === 'CLEAR') {
        claimedBookingIdsRef.current.delete(bookingId);
        // The server already knows; stop only the local uploader (notifyServer = false).
        void workerTrackingLifecycle.stopTracking(bookingId, 'STOPPED', false).catch(() => {});
        setActiveJob(null);
        void storageService.clearActiveJob();
        setActiveBannerAlert(clearReasonMessage(action.reason));
        reconcileMissesRef.current = 0;
      }
    };

    const timer = setInterval(() => void check(), 15_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
    // The identity and status of the job are what the check depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, activeJob?.id, activeJob?.bookingId, activeJob?.status]);

  // Settings
  const [settings, setSettings] = useState<AppSettings>({
    pushNotifications: true,
    soundAlerts: true,
    smsUpdates: true,
    language: 'English',
    darkMode: false,
  });

  // Availability & Scheduling State
  const [weeklySchedule, setWeeklySchedule] = useState<DaySchedule[]>([]);
  const [dateAvailability, setDateAvailability] = useState<Record<string, DateAvailabilityRecord>>({});
  const [timeOffList, setTimeOffList] = useState<TimeOffItem[]>([]);
  // null = loaded fine (an empty list then genuinely means "nothing configured/scheduled"); a string = the request FAILED.
  const [availabilityError, setAvailabilityError] = useState<string | null>(null);
  const [slotsError, setSlotsError] = useState<string | null>(null);
  // Live Schedule & Slots
  const [allScheduleSlots, setAllScheduleSlots] = useState<WorkerScheduleSlot[]>([]);
  const [todaySchedule, setTodaySchedule] = useState<WorkerTodaySchedule | null>(null);
  const [upcomingSchedule, setUpcomingSchedule] = useState<WorkerScheduleSlot[]>([]);

  const addNotification = (item: Omit<NotificationItem, 'id' | 'timestamp' | 'isRead'>) => {
    const newNotif: NotificationItem = {
      ...item,
      id: `notif-${Date.now()}`,
      timestamp: 'Just now',
      isRead: false,
    };
    setNotifications((prev) => [newNotif, ...prev]);
  };

  // Listen for FCM foreground pushes & trigger penetrating haptic alert + immediate request reconcile
  useEffect(() => {
    const unsubscribe = fcmService.onMessage((msg) => {
      if (msg.notification) {
        // High-priority sound & haptic alert feedback for incoming dispatch
        alertFeedbackService.playJobAlertFeedback();
        setActiveBannerAlert(`${msg.notification.title} - ${msg.notification.body}`);
        addNotification({
          title: msg.notification.title,
          body: msg.notification.body,
          type: 'job',
        });
      }
      if (apiClient.hasSignedSession()) {
        fetchJobRequests().catch(() => {});
        fetchAllScheduleSlots().catch(() => {});
      }
    });
    return unsubscribe;
  }, []);


  /**
   * Fetch Live Service Catalog from Backend: GET /services
   * Replaces mock service IDs with real PostgreSQL database UUIDs
   */
  const fetchServicesCatalog = async () => {
    setServicesLoading(true);
    setServicesError(null);
    try {
      const [liveServices, workerSvcResp] = await Promise.all([
        workerApiService.getServices(),
        apiClient.hasSignedSession()
          ? workerApiService.getWorkerServices().catch(() => null)
          : Promise.resolve(null),
      ]);
      if (!Array.isArray(liveServices)) {
        setServicesError('Unexpected services response from server.');
        return;
      }

      const eligMap: Record<string, 'PENDING' | 'APPROVED' | 'REJECTED'> = {};
      if (workerSvcResp && Array.isArray((workerSvcResp as any).services)) {
        for (const ws of (workerSvcResp as any).services) {
          if (ws?.serviceId && ws?.approvalStatus) {
            eligMap[String(ws.serviceId)] = ws.approvalStatus;
          }
        }
      }
      if (workerSvcResp) {
        setWorker((prev) => ({
          ...prev,
          ...(workerSvcResp.serviceIds.length > 0 ? { selectedServices: workerSvcResp.serviceIds } : {}),
          serviceEligibilityMap: eligMap,
        }));
      }

      const mappedServices: ServiceCategory[] = liveServices
        .filter((item: any) => item && (item.serviceId || item.id))
        .map((item: any) => {
          const serviceId = String(item.serviceId || item.id);
          const subServices: SubService[] = Array.isArray(item.subServices)
            ? item.subServices.map((sub: any) => ({
                id: String(sub.subServiceId || sub.id),
                serviceCategoryId: serviceId,
                name: sub.name,
                description: sub.unitLabel || sub.description,
                price: Number(sub.basePrice ?? sub.price ?? 0),
              }))
            : [];

          return {
            id: serviceId,
            serviceCode: item.serviceCode,
            status: item.status,
            name: item.name,
            slug: item.slug,
            icon: 'construct',
            imageUrl: item.imageUrl || item.bannerImageUrl || '',
            description: item.shortDescription || item.subtitle || item.description || '',
            shortDescription: item.shortDescription || item.subtitle || '',
            basePrice: Number(item.basePrice ?? item.startingPrice ?? subServices[0]?.price ?? 0),
            workerPayout: item.workerPayout != null ? Number(item.workerPayout) : undefined,
            estimatedMinutes: Number(item.minDurationMinutes ?? item.estimatedMinutes ?? 60),
            minDurationMinutes: item.minDurationMinutes != null ? Number(item.minDurationMinutes) : undefined,
            maxDurationMinutes: item.maxDurationMinutes != null ? Number(item.maxDurationMinutes) : undefined,
            pricingType: item.pricingType || 'FIXED',
            pricingVersion: item.pricingVersion != null ? Number(item.pricingVersion) : 1,
            bookingTypes: Array.isArray(item.bookingTypes) ? item.bookingTypes : ['INSTANT', 'SCHEDULED'],
            approvalStatus: eligMap[serviceId],
            includedTasks: Array.isArray(item.includedTasks) ? item.includedTasks : undefined,
            excludedTasks: Array.isArray(item.excludedTasks) ? item.excludedTasks : undefined,
            equipmentRequirements: item.equipmentRequirements,
            requireCompletionPhoto: item.requireCompletionPhoto,
            requireStartPin: item.requireStartPin,
            genderPreference: item.genderPreference,
            defaultSubServiceId: item.defaultSubServiceId ? String(item.defaultSubServiceId) : subServices[0]?.id,
            selected: worker.selectedServices.includes(serviceId) || eligMap[serviceId] === 'APPROVED',
            subServices,
          };
        });

      setServices(mappedServices);
    } catch (err: any) {
      const msg =
        err?.response?.data?.message ||
        err?.message ||
        'Unable to load services from server. Check your connection and try again.';
      console.info('[AppContext] fetchServicesCatalog notice:', msg);
      setServicesError(msg);
    } finally {
      setServicesLoading(false);
    }
  };

  // GPS Location Stream (matches backend POST /workers/location)
  const hasRealGpsFixRef = React.useRef(false);
  const [workerLocation, setWorkerLocation] = useState<{ lat: number; lng: number }>({
    lat: 0,
    lng: 0,
  });

  /**
   * Fetch Live Worker Profile: GET /workers/profile
   * Matches AppContext.tsx fields directly from live backend contract.
   */
  const fetchWorkerProfile = async (): Promise<any> => {
    try {
      const profile = await workerApiService.getWorkerProfile();
      if (profile) {
        const workerId = profile.workerId || profile.id;
        const userId = profile.userId || profile.user?.userId || apiClient.getUserId() || '';
        const fullName = profile.fullName || profile.user?.fullName || worker.name;
        const phone = profile.phoneNumber || profile.user?.phoneNumber || worker.phone;
        const email = profile.user?.email || worker.email;
        const rawPincodes = profile.workingPincodes;
        const hasPincodesField = rawPincodes !== undefined;
        const parsedPincodes: string[] | undefined = !hasPincodesField
          ? undefined
          : Array.isArray(rawPincodes)
            ? rawPincodes.map((s: any) => String(s || '').trim()).filter((s: string) => /^\d{6}$/.test(s))
            : typeof rawPincodes === 'string'
              ? rawPincodes.split(/[,;|\s\[\]"']+/).map((s: string) => s.trim()).filter((s: string) => /^\d{6}$/.test(s))
              : [];
        const parsedServiceIds = Array.isArray(profile.serviceIds)
          ? profile.serviceIds
          : Array.isArray(profile.services)
            ? profile.services.map((s: any) => s?.serviceId || s?.id || s).filter((v: any) => typeof v === 'string')
            : undefined;
        const parsedSubServiceIds = Array.isArray(profile.subServiceIds)
          ? profile.subServiceIds
          : undefined;

        const kycSubmitted = Boolean(
          profile.isVerified ||
            profile.kycStatus === 'APPROVED' ||
            profile.kycStatus === 'PENDING'
        );

        setWorker((prev) => ({
          ...prev,
          id: workerId || '',
          userId: userId || prev.userId,
          name: fullName,
          phone,
          email,
          address: profile.address || prev.address,
          rating: typeof profile.rating === 'number' ? profile.rating : prev.rating,
          completedJobsCount: typeof profile.jobsCompleted === 'number' ? profile.jobsCompleted : prev.completedJobsCount,
          isVerified: profile.isVerified ?? prev.isVerified,
          isKycVerified: kycSubmitted || prev.isKycVerified,
          selectedServices: parsedServiceIds ?? prev.selectedServices,
          subServiceIds: parsedSubServiceIds ?? prev.subServiceIds,
          availability: {
            ...prev.availability,
            isOnline: profile.isOnline ?? prev.availability.isOnline,
          },
          workingPincodes: parsedPincodes ?? prev.workingPincodes,
        }));

        if (parsedPincodes !== undefined) {
          setWorkingPincodes(parsedPincodes);
        }

        if (userId) {
          apiClient.setUserId(userId);
        }

        const currentToken = apiClient.getAuthToken();
        if (currentToken && userId) {
          setWorker((latest) => {
            storageService.saveAuthSession(currentToken, userId, {
              ...latest,
              id: workerId || latest.id,
              userId,
              name: fullName,
              phone,
              email,
              isVerified: profile.isVerified ?? latest.isVerified,
              workingPincodes: parsedPincodes ?? latest.workingPincodes,
            });
            return latest;
          });
        }

        return profile;
      }
    } catch (err: any) {
      const status: number | undefined = err?.status ?? err?.response?.status;
      if (status === 401 || status === 403) {
        // Session expired / invalid token -- re-throw so session restore can handle it
        console.warn('[AppContext] fetchWorkerProfile: auth error, re-throwing', status);
      throw err;
      }
      // Network / server errors: log but do not crash the UI -- UI still shows cached data
      console.warn('[AppContext] fetchWorkerProfile error:', status, err?.message);
      return null;
    }
    return null;
  };

  /**
   * Fetch Live Pending Requests: GET /workers/bookings/requests
   * Distinguishes genuine HTTP 200 empty arrays from auth/HTTP/network failures.
   */
  const fetchJobRequests = async () => {
    setJobRequestsLoading(true);
    try {
      const backendRequests = await workerApiService.getJobRequests();
      setJobRequestsError(null);
      const seen = new Set<string>();
      const mappedJobs = backendRequests
        .map(mapBackendBookingToJob)
        .filter((j) => {
          const key = resolveBookingUuid(j.bookingId, j.id);
          if (!key || seen.has(key) || claimedBookingIdsRef.current.has(key) || isJobOfferExpired(j)) {
            return false;
          }
          seen.add(key);
          return true;
        });
      setJobRequests((prev) => {
        const prevIds = new Set(prev.map((j) => resolveBookingUuid(j.bookingId, j.id)));
        const freshUnalerted = mappedJobs.find((j) => {
          const idKey = resolveBookingUuid(j.bookingId, j.id);
          return !prevIds.has(idKey) && !alertedDispatchIdsRef.current.has(idKey);
        });
        if (freshUnalerted) {
          alertedDispatchIdsRef.current.add(resolveBookingUuid(freshUnalerted.bookingId, freshUnalerted.id));
          alertFeedbackService.playJobAlertFeedback();
          setActiveBannerAlert(`⚡ New job dispatch available: ${freshUnalerted.serviceName}`);
        }
        return mappedJobs;
      });
    } catch (err: any) {
      const classified = classifyBookingRequestError(err);
      setJobRequestsError(classified);
      if (classified.kind === 'AUTH_REQUIRED' || classified.kind === 'FORBIDDEN') {
        setJobRequests([]);
      }
      console.warn('[AppContext] fetchJobRequests failed:', {
        kind: classified.kind,
        status: classified.status,
        code: classified.code,
      });
    } finally {
      setJobRequestsLoading(false);
    }
  };

  const refreshLocation = async () => {
    try {
      const loc = await locationService.getCurrentLocation();
      if (loc) {
        hasRealGpsFixRef.current = true;
        setLocationData(loc);
        setWorkerLocation({ lat: loc.latitude, lng: loc.longitude });
        const primaryZone = workingPincodes[0] || worker.workingPincodes?.[0];
        await workerApiService.updateLiveLocation(loc.latitude, loc.longitude, primaryZone);
        alertFeedbackService.playTouchFeedback('light');
        setActiveBannerAlert(`📍 Location refreshed: ${loc.locality}, ${loc.city}`);
      }
    } catch (e: any) {
      console.warn('[AppContext] refreshLocation error:', e?.message);
    }
  };

  // Low-Connectivity Caching & Session: Restore active job, duty status, and auth session
  useEffect(() => {
    const restorePersistedState = async () => {
      let backendDutyResolved = false;
      let hasWorkerRecord = false;
      try {
        const authSession = await storageService.loadAuthSession();
        if (authSession.token && authSession.userId && isJwtToken(authSession.token)) {
          apiClient.setAuthToken(authSession.token);
          apiClient.setUserId(authSession.userId);
          // Only hydrate cached worker profile when its userId matches the active token's userId
          // so stale cross-account workerIds never subscribe on WebSocket.
          if (
            authSession.workerProfile &&
            (!authSession.workerProfile.userId || authSession.workerProfile.userId === authSession.userId)
          ) {
            setWorker({ ...INITIAL_WORKER_PROFILE, ...authSession.workerProfile, userId: authSession.userId });
          } else {
            setWorker({ ...INITIAL_WORKER_PROFILE, userId: authSession.userId });
          }
          // Fetch live worker profile from backend GET /workers/profile (authoritative duty status)
          let liveProfile: any = null;
          let authRejected = false;
          try {
            liveProfile = await fetchWorkerProfile();
          } catch (profileErr: any) {
            const status = profileErr?.status ?? profileErr?.response?.status;
            if (status === 401 || status === 403) {
              authRejected = true;
            }
          }
          if (authRejected) {
            await storageService.clearAuthSession();
            apiClient.clearSession();
            setWorker(INITIAL_WORKER_PROFILE);
            setIsAuthenticated(false);
          } else {
            setIsAuthenticated(true);
            if (liveProfile && typeof liveProfile.isOnline === 'boolean') {
              backendDutyResolved = true;
            }
            hasWorkerRecord = Boolean(
              liveProfile?.workerId ||
                (authSession.workerProfile?.id && authSession.workerProfile.id !== authSession.userId)
            );
          }
        } else {
          apiClient.setAuthToken(null);
          apiClient.setUserId(null);
          setIsAuthenticated(false);
        }

        let restoredJob: Job | null = null;
        try {
          const serverJobs = await workerApiService.getWorkerJobs();
          const ongoing = serverJobs.find((j: any) =>
            ['accepted', 'travelling', 'on_the_way', 'arrived', 'started', 'in_progress'].includes(
              String(j.status).toLowerCase()
            )
          );
          if (ongoing) {
            restoredJob = mapBackendBookingToJob(ongoing);
          }
        } catch {}

        if (!restoredJob) {
          const cachedJob = await storageService.loadActiveJob();
          if (cachedJob && cachedJob.status !== 'completed' && cachedJob.status !== 'cancelled') {
            restoredJob = cachedJob;
          }
        }

        if (restoredJob) {
          setActiveJob(restoredJob);
          await storageService.saveActiveJob(restoredJob);
          const restoredIsScheduled =
            restoredJob.bookingType === 'SCHEDULED' ||
            String(restoredJob.bookingType || '').trim().toUpperCase() === 'SCHEDULED' ||
            (!restoredJob.bookingType && Boolean(restoredJob.scheduledAt));
          if (restoredJob.status === 'travelling' && restoredJob.bookingType !== 'SCHEDULED' && !restoredIsScheduled) {
            const bId = resolveBookingUuid(restoredJob.bookingId, restoredJob.id);
            const custLat = (restoredJob as any)?.customerLat ?? restoredJob.location?.latitude;
            const custLng = (restoredJob as any)?.customerLng ?? restoredJob.location?.longitude;
            const lat = Number(custLat);
            const lng = Number(custLng);
            const customerLoc = Number.isFinite(lat) && Number.isFinite(lng)
              ? { latitude: lat, longitude: lng }
              : undefined;
            void workerTrackingLifecycle.startTravelTracking(bId, undefined, undefined, customerLoc, restoredJob.bookingType);
          } else if (restoredIsScheduled) {
            const bId = resolveBookingUuid(restoredJob.bookingId, restoredJob.id);
            void workerTrackingLifecycle.stopTracking(bId, 'STOPPED', false);
          }
        } else {
          setActiveJob(null);
          await storageService.clearActiveJob();
        }
        // When the backend has not answered yet, the partner is NOT shown as online. A duty flag cached on the phone
        // is not authoritative (it is how "Online · Receiving jobs" appeared next to an unfinished setup); the
        // availability card shows "Checking your status…" until GET /workers/eligibility replies.
        if (!backendDutyResolved) {
          console.log('[AppContext] backend duty status not resolved yet; ignoring the cached duty flag');
        }
      } catch (err) {
        console.warn('[AppContext] Error restoring persisted state:', err);
      } finally {
        fetchServicesCatalog();
        if (apiClient.hasSignedSession()) {
          fetchAvailabilityData();
          fetchAllScheduleSlots();
        }
        fcmService.getFCMToken().catch(() => {});
      }
    };
    restorePersistedState();

    // Initialize current location silently
    locationService.getCurrentLocation().then((loc) => {
      if (loc) {
        hasRealGpsFixRef.current = true;
        setLocationData(loc);
        setWorkerLocation({ lat: loc.latitude, lng: loc.longitude });
      }
    }).catch(() => {});
  }, []);

  // Real-time WebSocket Order Subscription
  useEffect(() => {
    const targetUserId = apiClient.getUserId() || worker.userId;
    const verifiedWorkerId =
      worker.id && (!worker.userId || worker.userId === targetUserId) ? worker.id : undefined;

    if (isAuthenticated && apiClient.hasSignedSession() && targetUserId) {
      webSocketService.connect(targetUserId, verifiedWorkerId);
    } else {
      webSocketService.disconnect();
    }

    const unsubReconnect = webSocketService.onReconnect(() => {
      if (apiClient.hasSignedSession()) {
        fetchJobRequests().catch(() => {});
        fetchAllScheduleSlots().catch(() => {});
        refreshEligibility().catch(() => {});
      }
    });

    const unsubWsAuth = webSocketService.onAuthFailure((msg) => {
      setJobRequestsError(
        classifyBookingRequestError({
          status: 401,
          code: 'AUTH_REQUIRED',
          message: msg || 'WebSocket authentication rejected.',
        })
      );
    });

    const unsubWs = webSocketService.onNewJobRequest((payload) => {
      const statusRaw = String(payload?.status || '').toUpperCase();
      const eventTypeRaw = String(payload?.type || '').toUpperCase();
      console.log('[AppContext] Real-time booking event via WebSocket:', {
        bookingId: payload?.bookingId ?? payload?.id ?? null,
        type: eventTypeRaw || null,
        status: statusRaw || null,
      });
      if (
        statusRaw === 'CANCELLED' ||
        eventTypeRaw === 'BOOKING_CANCELLED' ||
        eventTypeRaw === 'BOOKING_REASSIGNED'
      ) {
        const targetId = resolveBookingUuid(payload?.bookingId, payload?.id);
        if (targetId) {
          claimedBookingIdsRef.current.delete(targetId);
          setJobRequests((prev) =>
            prev.filter((j) => resolveBookingUuid(j.bookingId, j.id) !== targetId)
          );
        }
        fetchAllScheduleSlots().catch(() => {});
        return;
      }
      if (
        eventTypeRaw === 'EXTENSION_APPROVED' ||
        eventTypeRaw === 'EXTENSION_REJECTED' ||
        eventTypeRaw === 'EXTENSION_REQUESTED'
      ) {
        const targetId = resolveBookingUuid(payload?.bookingId);
        const approved = eventTypeRaw === 'EXTENSION_APPROVED';
        const rejected = eventTypeRaw === 'EXTENSION_REJECTED';
        if (approved || rejected) {
          setActiveBannerAlert(
            approved
              ? 'Customer approved your extra service time!'
              : 'Customer declined the extra time request.'
          );
          addNotification({
            title: approved ? 'Extra Time Approved' : 'Extra Time Declined',
            body: approved
              ? `Updated completion & payout applied${payload?.additionalMinutes ? ` (+${payload.additionalMinutes} mins)` : ''}.`
              : payload?.reason || 'Proceed within the confirmed service duration.',
            type: 'job',
            jobId: targetId,
          });
        }
        if (targetId) {
          workerApiService
            .getBookingDetails(targetId)
            .then((fresh) => {
              if (!fresh) return;
              const mapped = mapBackendBookingToJob(fresh);
              setActiveJob((prev) =>
                prev && resolveBookingUuid(prev.bookingId, prev.id) === targetId
                  ? { ...prev, ...mapped, status: prev.status }
                  : prev
              );
            })
            .catch(() => {});
        }
        fetchAllScheduleSlots().catch(() => {});
        return;
      }
      const payloadBookingType = String(payload?.bookingType || '').trim().toUpperCase();
      if (
        statusRaw === 'CONFIRMED' ||
        eventTypeRaw === 'SCHEDULED_BOOKING_CONFIRMED' ||
        (payloadBookingType === 'SCHEDULED' && (statusRaw === 'ACCEPTED' || statusRaw === 'SCHEDULED'))
      ) {
        alertFeedbackService.playJobAlertFeedback();
        const serviceLabel = payload?.serviceName || 'Scheduled Service';
        setActiveBannerAlert(`📅 Scheduled booking confirmed: ${serviceLabel}`);
        addNotification({
          title: '📅 Scheduled Booking Confirmed!',
          body: `${serviceLabel} at ${payload?.customerAddress || 'Customer Location'}. Check your Schedule.`,
          type: 'job',
          jobId: payload?.bookingId,
        });
        fetchAllScheduleSlots().catch(() => {});
        return;
      }

      const newJob = mapBackendBookingToJob(payload);
      const jobKey = resolveBookingUuid(newJob.bookingId, newJob.id);
      if (!jobKey || claimedBookingIdsRef.current.has(jobKey) || isJobOfferExpired(newJob)) return;
      const alreadyAlerted = alertedDispatchIdsRef.current.has(jobKey);
      alertedDispatchIdsRef.current.add(jobKey);
      if (!alreadyAlerted) {
        alertFeedbackService.playJobAlertFeedback();
      }
      setJobRequestsError(null);
      setJobRequests((prev) => {
        const exists = prev.some((j) => resolveBookingUuid(j.bookingId, j.id) === jobKey);
        if (exists) return prev;
        return [newJob, ...prev];
      });
      if (!alreadyAlerted) {
        setActiveBannerAlert(`⚡ New job dispatch: ${newJob.serviceName} (${newJob.jobId})`);
        addNotification({
          title: '⚡ New Service Order Request!',
          body: `${newJob.serviceName} nearby in ${newJob.location.address}. Tap to view and accept.`,
          type: 'job',
          jobId: newJob.bookingId,
        });
      }
    });

    const unsubCatalog = webSocketService.onServiceCatalogUpdate(() => {
      fetchServicesCatalog().catch(() => {});
    });

    return () => {
      unsubReconnect();
      unsubWsAuth();
      unsubWs();
      unsubCatalog();
    };
  }, [isAuthenticated, worker.id, worker.userId]);

  // Recover missed pending booking requests when returning to foreground
  useEffect(() => {
    if (!isAuthenticated) return;
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && apiClient.hasSignedSession()) {
        const uid = apiClient.getUserId() || worker.userId;
        const wid = worker.id && (!worker.userId || worker.userId === uid) ? worker.id : undefined;
        if (uid && !webSocketService.isConnected()) {
          webSocketService.connect(uid, wid);
        }
        fetchJobRequests().catch(() => {});
        fetchAllScheduleSlots().catch(() => {});
        refreshEligibility().catch(() => {});
      }
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, worker.userId, worker.id]);

  // Prune expired booking offers from local state so stale requests never linger
  useEffect(() => {
    if (jobRequests.length === 0) return;
    const pruneTimer = setInterval(() => {
      setJobRequests((prev) => {
        const fresh = prev.filter((j) => !isJobOfferExpired(j));
        return fresh.length === prev.length ? prev : fresh;
      });
    }, 10_000);
    return () => clearInterval(pruneTimer);
  }, [jobRequests.length]);

  // Low-Connectivity Caching: Persist active job whenever its state progresses or updates
  useEffect(() => {
    storageService.saveActiveJob(activeJob);
  }, [activeJob]);

  // Background/Foreground GPS heartbeat stream (every 20s) & incoming dispatch polling (every 15s) while online
  const isEffectivelyOnline = worker.availability.isOnline || eligibility?.readyForBookings === true;
  const heartbeatFailuresRef = React.useRef(0);
  useEffect(() => {
    let heartbeatInterval: any;
    let requestsInterval: any;
    let immediateTimer: any;

    const handleHeartbeatSuccess = () => {
      heartbeatFailuresRef.current = 0;
    };

    const handleHeartbeatFailure = (err: any) => {
      heartbeatFailuresRef.current += 1;
      const status = err?.response?.status ?? err?.status ?? 'network';
      console.warn(
        `[AppContext] Location heartbeat failed (attempt ${heartbeatFailuresRef.current}, status=${status}); refreshing eligibility.`
      );
      void refreshEligibility();
    };

    const refreshLocationAndHeartbeat = () => {
      locationService
        .getCurrentLocation(true)
        .then((loc) => {
          if (!loc) {
            heartbeatFailuresRef.current += 1;
            console.warn(
              `[AppContext] Location fix unavailable for heartbeat (attempt ${heartbeatFailuresRef.current}).`
            );
            if (heartbeatFailuresRef.current >= 2) {
              void refreshEligibility();
            }
            return;
          }
          hasRealGpsFixRef.current = true;
          const next = { lat: loc.latitude, lng: loc.longitude };
          setWorkerLocation(next);
          workerApiService
            .sendLocationHeartbeat(next.lat, next.lng, primaryZoneRef.current)
            .then(handleHeartbeatSuccess)
            .catch(handleHeartbeatFailure);
        })
        .catch((err: any) => {
          heartbeatFailuresRef.current += 1;
          const code = err?.code ?? 'LOCATION_ERROR';
          console.warn(
            `[AppContext] Failed to read GPS for heartbeat (attempt ${heartbeatFailuresRef.current}, code=${code}); refreshing eligibility.`
          );
          void refreshEligibility();
        });
    };

    if (isEffectivelyOnline) {
      if (apiClient.hasSignedSession()) {
        const currentZone = primaryZoneRef.current;
        if (hasRealGpsFixRef.current) {
          workerApiService
            .sendLocationHeartbeat(workerLocation.lat, workerLocation.lng, currentZone)
            .then(handleHeartbeatSuccess)
            .catch(handleHeartbeatFailure);
        } else {
          refreshLocationAndHeartbeat();
        }
        immediateTimer = setTimeout(() => {
          fetchJobRequests().catch(() => {});
          fetchAllScheduleSlots().catch(() => {});
        }, 100);
      }

      // Heartbeat every 20s (contract: 15-30s while online) using genuine device GPS only (no random jitter)
      heartbeatInterval = setInterval(() => {
        if (!apiClient.hasSignedSession()) return;
        refreshLocationAndHeartbeat();
      }, 20000);

      // Poll incoming job dispatch requests & scheduled slots every 15s (WebSocket handles instant push)
      requestsInterval = setInterval(() => {
        if (!apiClient.hasSignedSession()) return;
        fetchJobRequests().catch(() => {});
        fetchAllScheduleSlots().catch(() => {});
      }, 15000);
    }

    return () => {
      if (immediateTimer) clearTimeout(immediateTimer);
      if (heartbeatInterval) clearInterval(heartbeatInterval);
      if (requestsInterval) clearInterval(requestsInterval);
    };
  }, [isEffectivelyOnline]);

  const updateWorkerProfile = (updates: Partial<WorkerProfile>) => {
    setWorker((prev) => {
      const next = { ...prev, ...updates };
      const currentToken = apiClient.getAuthToken();
      const currentUserId = apiClient.getUserId() || next.id;
      if (currentToken && currentUserId) {
        storageService.saveAuthSession(currentToken, currentUserId, next);
      }
      return next;
    });
  };

  const toggleServiceSelection = (serviceId: string) => {
    const exists = worker.selectedServices.includes(serviceId);
    const updated = exists
      ? worker.selectedServices.filter((id) => id !== serviceId)
      : [...worker.selectedServices, serviceId];

    const allSelectedSubServiceIds: string[] = [];
    services.forEach((s) => {
      if (!updated.includes(s.id)) return;
      if (s.subServices && s.subServices.length > 0) {
        s.subServices.forEach((sub) => allSelectedSubServiceIds.push(sub.id));
      } else if (s.defaultSubServiceId) {
        allSelectedSubServiceIds.push(s.defaultSubServiceId);
      }
    });

    setWorker((prev) => ({
      ...prev,
      selectedServices: updated,
      subServiceIds: allSelectedSubServiceIds,
    }));

    // Side effect outside state updater so React StrictMode never fires duplicate POST calls.
    // Skip during early Step 4 onboarding before a workers row exists; Step 4 Continue and Step 5 persist services/KYC.
    if (apiClient.hasSignedSession() && Boolean(worker.id)) {
      workerApiService
        .updateWorkerServices(
          updated,
          allSelectedSubServiceIds.length ? allSelectedSubServiceIds : undefined,
          worker.workingPincodes?.length ? worker.workingPincodes : undefined
        )
        .catch(() => {});
    }
  };

  const updateAvailability = (availability: WorkerProfile['availability']) => {
    setWorker((prev) => ({ ...prev, availability }));
  };

  const updateWorkingPincodes = async (pincodes: string[]): Promise<boolean> => {
    try {
      const cleaned: string[] = [];
      const seen = new Set<string>();
      for (const raw of pincodes) {
        const pin = String(raw || '').trim();
        if (!pin) continue;
        if (!/^\d{6}$/.test(pin)) {
          throw new Error(`Invalid PIN code "${pin}". Must be exactly 6 digits.`);
        }
        if (seen.has(pin)) {
          throw new Error(`Duplicate PIN code "${pin}" is not allowed.`);
        }
        seen.add(pin);
        cleaned.push(pin);
      }
      if (!apiClient.hasSignedSession()) {
        Alert.alert('Sign In Required', 'Please sign in with OTP to save your working PIN codes.');
        return false;
      }
      await workerApiService.updateWorkerServices(
        worker.selectedServices?.length ? worker.selectedServices : undefined,
        worker.subServiceIds?.length ? worker.subServiceIds : undefined,
        cleaned
      );
      setWorkingPincodes(cleaned);
      setWorker((prev) => {
        const next = { ...prev, workingPincodes: cleaned };
        const tok = apiClient.getAuthToken();
        const uid = apiClient.getUserId();
        if (tok && uid) {
          storageService.saveAuthSession(tok, uid, next);
        }
        return next;
      });
      void refreshEligibility();
      return true;
    } catch (err: any) {
      const serverMsg =
        err?.response?.data?.message || err?.message || 'Unable to update your working PIN codes on the server.';
      console.warn('[AppContext] updateWorkingPincodes failed:', serverMsg);
      Alert.alert('Working PIN Codes Not Saved', serverMsg);
      return false;
    }
  };

  const toggleOnlineStatus = async (explicitNext?: boolean) => {
    const prevStatus = worker.availability.isOnline;
    const nextStatus = typeof explicitNext === 'boolean' ? explicitNext : !prevStatus;
    alertFeedbackService.playTouchFeedback('medium');

    try {
      let coords: { lat: number; lng: number } | undefined;

      if (nextStatus) {
        const hasPerm = await locationService.checkPermission().catch(() => false);
        if (!hasPerm) {
          await locationService.requestPermission().catch(() => false);
        }
        const realLoc = await locationService.getCurrentLocation(true).catch(() => null);
        if (realLoc) {
          hasRealGpsFixRef.current = true;
          coords = { lat: realLoc.latitude, lng: realLoc.longitude };
          setLocationData(realLoc);
          setWorkerLocation(coords);
        } else {
          const cached = locationService.getLastKnownLocation();
          if (cached && hasRealGpsFixRef.current) {
            coords = { lat: cached.latitude, lng: cached.longitude };
          }
        }
      }

      const res = await workerApiService.updateDutyStatus(nextStatus, coords);
      // Only what the backend confirms. (updateDutyStatus throws when the answer does not say; it no longer falls
      // back to the value that was requested, which is how a refused or lost request used to look like "Online".)
      const updatedOnline = res.isOnline;

      setWorker((prev) => ({
        ...prev,
        availability: {
          ...prev.availability,
          isOnline: updatedOnline,
        },
      }));
      useWorkerStore.getState().setOnlineStatus(updatedOnline);
      storageService.saveDutyStatus(updatedOnline);

      if (updatedOnline) {
        setGpsStatus('online');
        const primaryZone = workingPincodes[0] || worker.workingPincodes?.[0];
        if (coords) {
          workerApiService.sendLocationHeartbeat(coords.lat, coords.lng, primaryZone).catch((hbErr: any) => {
            const status = hbErr?.response?.status ?? hbErr?.status ?? 'network';
            console.warn(`[AppContext] Initial online heartbeat failed (status=${status}); refreshing eligibility.`);
            void refreshEligibility();
          });
        }
        const targetId = apiClient.getUserId() || worker.userId || worker.id;
        if (targetId) {
          webSocketService.connect(targetId, worker.id);
        }
        fetchJobRequests().catch(() => {});
      } else {
        setGpsStatus('offline');
        locationService.stopLiveTracking();
      }
      // Ask the backend again: "Online" on screen means ONLINE_READY from the backend, not "the switch was flipped".
      void refreshEligibility();
    } catch (err: any) {
      const errorMsg = err?.response?.data?.message || err?.message || 'Server rejected duty status update.';
      console.warn('[AppContext] toggleOnlineStatus rejected by server:', errorMsg);
      setWorker((prev) => ({
        ...prev,
        availability: {
          ...prev.availability,
          isOnline: prevStatus,
        },
      }));
      useWorkerStore.getState().setOnlineStatus(prevStatus);
      setGpsStatus(prevStatus ? 'online' : 'offline');

      // The backend refused because something is missing (verification, services, PIN codes, location, a pause):
      // stay offline and say exactly what, with a way to fix location.
      const refusal = parseNotEligibleError(err?.response?.data);
      if (refusal) {
        void refreshEligibility();
        const lines = refusal.missing.length > 0
          ? refusal.missing.map((m) => `• ${m.message}`).join('\n')
          : refusal.message;
        const buttons: Array<{ text: string; onPress?: () => void }> = [{ text: 'OK' }];
        if (hasLocationRequirement(refusal.missing)) {
          buttons.unshift({ text: 'Open settings', onPress: () => { void Linking.openSettings(); } });
        }
        Alert.alert("You can't go online yet", lines, buttons);
        return;
      }

      const isProfileOrKycMissing =
        err?.response?.status === 404 ||
        /worker profile not found|kyc/i.test(errorMsg);
      Alert.alert(
        isProfileOrKycMissing ? 'Complete Partner Setup' : 'Duty Status Not Updated',
        isProfileOrKycMissing
          ? `${errorMsg}\n\nPlease complete your partner registration and KYC setup before going online.`
          : errorMsg
      );
    }
  };

  /**
   * Fetch Weekly Availability and Time-Off from backend
   */
  const fetchAvailabilityData = async () => {
    try {
      const [schedule, timeOff, perDate] = await Promise.all([
        workerApiService.getWeeklyAvailability(),
        workerApiService.getTimeOff(),
        workerApiService.getDateAvailability().catch(() => [] as DateAvailabilityRecord[]),
      ]);
      setAvailabilityError(null);
      if (Array.isArray(perDate)) {
        const nextMap: Record<string, DateAvailabilityRecord> = {};
        for (const entry of perDate) {
          if (entry?.date) nextMap[entry.date] = entry;
        }
        setDateAvailability(nextMap);
      }
      if (Array.isArray(schedule)) {
        // An empty answer is a real answer (nothing configured): it replaces whatever was shown before.
        setWeeklySchedule(schedule);
      }
      if (Array.isArray(schedule) && schedule.length > 0) {
        const activeRows = schedule.filter((d) => d.isAvailable);
        const activeDays = activeRows.map((d) => (d.dayName || '').substring(0, 3)).filter(Boolean);
        const firstActive = activeRows[0] || schedule[0];
        setWorker((prev) => ({
          ...prev,
          availability: {
            ...prev.availability,
            days: activeDays,
            startHour: firstActive?.startTime || prev.availability.startHour,
            endHour: firstActive?.endTime || prev.availability.endHour,
          },
        }));
      }
      if (Array.isArray(timeOff)) {
        setTimeOffList(timeOff);
      }
    } catch (err) {
      console.warn('[AppContext] fetchAvailabilityData notice:', err);
      // Keep what was shown before and SAY the refresh failed; never substitute made-up hours.
      setAvailabilityError("Couldn't load your working hours.");
    }
  };

  /**
   * Save Weekly Availability schedule to backend: POST /workers/availability
   */
  const saveWeeklySchedule = async (schedule: DaySchedule[]): Promise<boolean> => {
    try {
      await workerApiService.saveWeeklyAvailability(schedule);
      setWeeklySchedule(schedule);
      const activeRows = schedule.filter((d) => d.isAvailable);
      const activeDays = activeRows.map((d) => (d.dayName || '').substring(0, 3)).filter(Boolean);
      const firstActive = activeRows[0] || schedule[0];
      setWorker((prev) => ({
        ...prev,
        availability: {
          ...prev.availability,
          days: activeDays,
          startHour: firstActive?.startTime || prev.availability.startHour,
          endHour: firstActive?.endTime || prev.availability.endHour,
        },
      }));
      setActiveBannerAlert('✅ Weekly availability schedule updated successfully!');
      return true;
    } catch (err: any) {
      console.error('[AppContext] saveWeeklySchedule error:', err);
      const serverMsg = err?.response?.data?.message || err?.message || 'Failed to update weekly schedule.';
      setActiveBannerAlert(`❌ ${serverMsg}`);
      return false;
    }
  };

  /**
   * Save per-date Morning/Afternoon/Evening slots: PUT /workers/availability/dates/{date}
   */
  const saveDateAvailability = async (
    date: string,
    slots: DateSlotWindow[],
    serviceId?: string | null
  ): Promise<boolean> => {
    try {
      const saved = await workerApiService.saveDateAvailability(date, slots, serviceId);
      setDateAvailability((prev) => ({
        ...prev,
        [date]: saved || { date, serviceId: serviceId || null, timezone: 'Asia/Kolkata', isExplicitlyCleared: slots.length === 0, slots },
      }));
      setActiveBannerAlert('✅ Availability slots saved for ' + date);
      return true;
    } catch (err: any) {
      console.error('[AppContext] saveDateAvailability error:', err);
      const serverMsg = err?.response?.data?.message || err?.message || 'Failed to save availability slots.';
      setActiveBannerAlert(`❌ ${serverMsg}`);
      return false;
    }
  };

  /**
   * Add Blocked Date / Time-Off: POST /workers/time-off
   */
  const addWorkerTimeOff = async (
    startDate: string,
    endDate: string,
    reason?: string
  ): Promise<boolean> => {
    try {
      const created = await workerApiService.addTimeOff(startDate, endDate, reason);
      if (created) {
        setTimeOffList((prev) => [created, ...prev]);
        setActiveBannerAlert(`📅 Dates blocked (${startDate} to ${endDate})`);
        return true;
      }
      return false;
    } catch (err: any) {
      console.error('[AppContext] addWorkerTimeOff error:', err);
      const msg = err?.response?.data?.message || 'Failed to block dates.';
      setActiveBannerAlert(`❌ ${msg}`);
      return false;
    }
  };

  /**
   * Delete Blocked Date / Time-Off: DELETE /workers/time-off/{id}
   */
  const deleteWorkerTimeOff = async (id: string): Promise<boolean> => {
    try {
      await workerApiService.deleteTimeOff(id);
      setTimeOffList((prev) => prev.filter((item) => item.timeOffId !== id));
      setActiveBannerAlert('Unblocked selected date range.');
      return true;
    } catch (err: any) {
      console.error('[AppContext] deleteWorkerTimeOff error:', err);
      return false;
    }
  };
  const fetchAllScheduleSlots = async () => {
    try {
      const today = await workerApiService.getTodaySchedule();
      const upcoming = await workerApiService.getUpcomingSchedule();

      const slots: WorkerScheduleSlot[] = [];
      if (Array.isArray(today?.schedule)) {
        slots.push(...today.schedule);
      }
      if (Array.isArray(upcoming)) {
        slots.push(...upcoming);
      }

      // Sort by scheduled time
      slots.sort((a, b) => {
        const timeA = a.scheduledAt || a.timeWindow || '';
        const timeB = b.scheduledAt || b.timeWindow || '';
        return timeA.localeCompare(timeB);
      });

      setAllScheduleSlots(slots);
      setTodaySchedule(today);
      setUpcomingSchedule(upcoming);
      setSlotsError(null);
    } catch (err) {
      console.warn('[AppContext] fetchAllScheduleSlots error:', err);
      // An empty list now always means "nothing scheduled"; a failure is reported separately.
      setSlotsError("Couldn't load your bookings and slots.");
    }
  };

  const updateSlotStatus = async (bookingId: string, status: string) => {
    try {
      if (status === 'CANCELLED') {
        await workerApiService.rejectBooking(bookingId);
      } else {
        await workerApiService.acceptBooking(bookingId);
      }
      await fetchAllScheduleSlots();
      alertFeedbackService.playSuccessFeedback();
      setActiveBannerAlert(`Booking ${status === 'CANCELLED' ? 'cancelled' : 'updated'} successfully`);
    } catch (err: any) {
      console.warn('[AppContext] updateSlotStatus error:', err);
      alertFeedbackService.playTouchFeedback('heavy');
    }
  };

  const setSlotAvailability = (identifier: string, isAvailable: boolean) => {
    setAllScheduleSlots((prev) =>
      prev.map((slot) =>
        (slot.bookingId === identifier || slot.scheduledAt === identifier)
          ? { ...slot, isAvailable, status: isAvailable ? 'SCHEDULED' : 'CANCELLED' }
          : slot
      )
    );
  };

  /**
   * Fetch Today's & Upcoming Work Schedule: GET /workers/schedule/today & upcoming
   */
  const fetchSchedules = async () => {
    try {
      const [today, upcoming] = await Promise.all([
        workerApiService.getTodaySchedule(),
        workerApiService.getUpcomingSchedule(),
      ]);
      if (today) setTodaySchedule(today);
      if (Array.isArray(upcoming)) setUpcomingSchedule(upcoming);
    } catch (err) {
      console.warn('[AppContext] fetchSchedules notice:', err);
    }
  };

  const uploadDocument = (docId: string, fileName: string, fileUri?: string) => {
    setDocuments((prev) =>
      prev.map((doc) => {
        if (doc.id === docId) {
          return {
            ...doc,
            fileName,
            fileUri,
            status: 'pending',
            uploadedAt: new Date().toISOString().split('T')[0],
          };
        }
        return doc;
      })
    );
  };

  const submitKycRegistration = async (kycData: {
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
  }) => {
    try {
      const res = await workerApiService.registerKyc({
        fullName: kycData.fullName ?? worker.name,
        avatarUrl: kycData.avatarUrl ?? worker.photoUri,
        gender: kycData.gender ?? (worker.gender ? worker.gender.toUpperCase() : undefined),
        dob: kycData.dob ?? (worker.dob || undefined),
        experienceYears: kycData.experienceYears ?? worker.experienceYears,
        ...kycData,
        serviceIds: kycData.serviceIds ?? worker.selectedServices,
        subServiceIds: kycData.subServiceIds ?? worker.subServiceIds,
      });
      const isKycSubmitted = Boolean(
        res?.isVerified || res?.kycStatus === 'APPROVED' || res?.kycStatus === 'PENDING'
      );
      setWorker((prev) => {
        const next = {
          ...prev,
          id: res?.workerId || prev.id,
          isVerified: res?.isVerified ?? prev.isVerified,
          isKycVerified: isKycSubmitted || prev.isKycVerified,
          rating: res?.rating ?? prev.rating,
          completedJobsCount: res?.jobsCompleted ?? prev.completedJobsCount,
        };
        const token = apiClient.getAuthToken();
        const userId = apiClient.getUserId() || next.userId || next.id;
        if (token && userId) {
          storageService.saveAuthSession(token, userId, next);
        }
        return next;
      });
      return res;
    } catch (err: any) {
      console.warn('[AppContext] submitKycRegistration error:', err?.response?.data?.message || err?.message || err);
      throw err;
    }
  };

  const updateBankDetails = (details: BankDetails) => {
    setBankDetails(details);
  };

  const acceptJob = async (jobId: string) => {
    const job = jobRequests.find((j) => j.id === jobId || j.bookingId === jobId);
    if (!job) return;

    // Real Booking UUID: Always use the bookingId from the accepted dispatch
    const bId = resolveBookingUuid(job.bookingId, job.id, jobId);
    if (claimedBookingIdsRef.current.has(bId)) return;

    // Pre-flight schedule conflict detection with worker buffer
    if (job.scheduledAt) {
      const candidateEndIso =
        job.expectedCompletionAt ||
        job.scheduledEndAt ||
        new Date(Date.parse(job.scheduledAt) + (job.durationMinutes || 60) * 60_000).toISOString();
      const bufferMins = Number(job.workerBufferMinutes ?? 0);
      const localConflict = (allScheduleSlots || []).find((slot) => {
        if (!slot?.bookingId || slot.bookingId === bId) return false;
        const slotStatus = String(slot.status || '').toUpperCase();
        if (slotStatus === 'CANCELLED' || slotStatus === 'COMPLETED' || slotStatus === 'REJECTED') {
          return false;
        }
        return hasScheduleOverlapWithBuffer(
          slot.scheduledAt,
          slot.scheduledEndAt,
          job.scheduledAt!,
          candidateEndIso,
          Math.max(bufferMins, Number(slot.bufferDurationMinutes ?? 0))
        );
      });
      if (localConflict) {
        const msg = `Schedule conflict with ${localConflict.serviceName || 'another booking'} (${localConflict.timeWindow || 'overlapping time'}).`;
        setActiveBannerAlert(`Conflict: ${msg}`);
        const err: any = new Error(msg);
        err.status = 409;
        err.code = 'SCHEDULE_CONFLICT';
        err.isConflict = true;
        err.isScheduleConflict = true;
        throw err;
      }
    }

    claimedBookingIdsRef.current.add(bId);
    const previousActiveJob = activeJob;

    const acceptedJob: Job = {
      ...job,
      id: bId,
      bookingId: bId,
      status: 'accepted',
      timeline: {
        ...job.timeline,
        acceptedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      },
    };

    setJobRequests((prev) => prev.filter((j) => j.id !== jobId && j.bookingId !== jobId));
    setActiveJob(acceptedJob);
    alertFeedbackService.playSuccessFeedback();
    setActiveBannerAlert(`🎉 Job #${job.jobId} accepted! Navigate to customer location.`);

    addNotification({
      title: '✅ Job Accepted',
      body: `You accepted booking #${job.jobId} for ${job.customer.name}`,
      type: 'job',
      jobId: bId,
    });

    // End-to-end Backend Job Accept (POST /workers/bookings/{bookingId}/accept)
    try {
      const resp = await workerApiService.acceptBooking(bId);
      if (resp) {
        setActiveJob((prev) =>
          prev
            ? {
                ...prev,
                bookingId: resp.bookingId || prev.bookingId || bId,
                totalAmount: resp.totalAmount || prev.totalAmount,
                price: resp.totalAmount || prev.price,
              }
            : null
        );
      }
      fetchSchedules().catch(() => {});
    } catch (err: any) {
      // A failed response does not prove the job was lost: the server also refuses a
      // repeat accept from the worker who already holds it. Check before rolling back.
      let couldVerify = true;
      const assigned: any[] = await workerApiService.getWorkerJobsStrict().catch(() => {
        couldVerify = false;
        return [];
      });
      const alreadyMine = assigned.some(
        (b: any) =>
          (b.bookingId || b.id) === bId &&
          ['accepted', 'confirmed', 'on_the_way', 'arrived', 'in_progress'].includes(
            String(b.status).toLowerCase()
          )
      );
      if (alreadyMine) {
        fetchSchedules().catch(() => {});
        return;
      }

      // If the server answered with a client error (409 taken, 400/403/404) the booking is not ours. If we simply
      // could not reach it to check (offline, timeout, 5xx) the accept may well have gone through: do NOT undo a
      // real assignment. Keep the job, say so, and let the next sync settle it.
      const answeredStatus = err?.status ?? err?.response?.status;
      const serverSaidNo = typeof answeredStatus === 'number' && answeredStatus >= 400 && answeredStatus < 500;
      if (!couldVerify && !serverSaidNo) {
        console.warn('[AppContext] acceptJob could not be confirmed either way; keeping the job:', err?.message);
        setActiveBannerAlert('Checking your booking with HomeEase… pull down to refresh if it does not update.');
        return;
      }

      claimedBookingIdsRef.current.delete(bId);
      console.warn('[AppContext] acceptJob backend sync error:', err);
      const isScheduleConflict = Boolean(
        err?.isScheduleConflict || err?.code === 'SCHEDULE_CONFLICT' || err?.code === 'WORKER_BUSY'
      );
      const isConflict = err?.status === 409 || err?.isConflict || err?.response?.status === 409;
      const errorMsg = isScheduleConflict
        ? err?.message || 'This booking overlaps with another confirmed job in your schedule.'
        : isConflict
          ? err?.message || 'Another partner accepted this job faster.'
          : err?.response?.data?.message || err?.message || 'Failed to accept booking.';
      setActiveJob(previousActiveJob ?? null);
      setJobRequests((prev) =>
        isScheduleConflict
          ? [job, ...prev.filter((j) => j.id !== jobId && j.bookingId !== jobId)]
          : isConflict
            ? prev
            : [job, ...prev.filter((j) => j.id !== jobId && j.bookingId !== jobId)]
      );
      setActiveBannerAlert(
        isScheduleConflict
          ? `Schedule Conflict: ${errorMsg}`
          : isConflict
            ? 'Job Taken: Another partner accepted this request faster.'
            : `Booking Conflict: ${errorMsg}`
      );
      alertFeedbackService.playTouchFeedback('heavy');
      throw err;
    }
  };

  const rejectJob = async (jobId: string, reason?: string) => {
    const job =
      jobRequests.find((j) => j.id === jobId || j.bookingId === jobId) ||
      (activeJob && (activeJob.id === jobId || activeJob.bookingId === jobId) ? activeJob : undefined);
    const bId = resolveBookingUuid(job?.bookingId, jobId);
    claimedBookingIdsRef.current.delete(bId);

    setJobRequests((prev) => prev.filter((j) => j.id !== jobId && j.bookingId !== jobId));
    if (activeJob && (activeJob.id === jobId || activeJob.bookingId === jobId || resolveBookingUuid(activeJob.bookingId, activeJob.id) === bId)) {
      await workerTrackingLifecycle.stopTracking(bId, 'CANCELLED').catch(() => {});
      setActiveJob(null);
      await storageService.clearActiveJob();
    } else {
      setActiveBannerAlert(
        '⚠️ Booking request rejected. Account temporarily blocked from new dispatches for 1 hour.'
      );
    }

    // End-to-end Backend Job Reject (POST /workers/bookings/{bookingId}/reject)
    try {
      await workerApiService.rejectBooking(bId, job?.serviceId);
    } catch (err: any) {
      const status = err?.status ?? err?.response?.status;
      console.warn('[AppContext] rejectJob backend sync notice:', { status, message: err?.message });
      if (status !== 404 && status !== 409) {
        setActiveBannerAlert(`Could not sync decline with server: ${err?.response?.data?.message || err?.message || 'Please retry.'}`);
        fetchJobRequests().catch(() => {});
      }
    }
  };

  const verifyJobPin = async (
    jobId: string,
    pinCode: string
  ): Promise<{ success: boolean; message: string; errorCode?: string; data?: any }> => {
    // Real Booking UUID: Always use the bookingId from the accepted dispatch (e.g. c4d32e1a-8f90-4a12-b34c-9f8e7d6c5b4a)
    const activeBookingId = resolveBookingUuid(jobId, activeJob?.bookingId, activeJob?.id);

    try {
      const res = await workerApiService.verifyBookingPin(
        activeBookingId,
        pinCode.trim()
      );

      const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      if (activeJob) {
        setActiveJob({
          ...activeJob,
          bookingId: res?.bookingId || activeJob.bookingId || activeBookingId,
          status: 'started',
          startedAt: res?.startedAt || new Date().toISOString(),
          timeline: {
            ...activeJob.timeline,
            startedAt: nowTime,
          },
        });
      }

      alertFeedbackService.playSuccessFeedback();
      workerTrackingLifecycle.stopTracking(activeBookingId);
      setActiveBannerAlert('Job started successfully!');
      return { success: true, message: 'Job started successfully!', data: res };
    } catch (err: any) {
      alertFeedbackService.playTouchFeedback('heavy');

      // ✅ Error Handling: Do not treat every 400 as "Wrong PIN". Only show "Wrong PIN" if error.response.data.error === "INVALID_PIN".
      let errorMessage = 'Failed to start job';
      const isInvalidPin = err.response?.data?.error === 'INVALID_PIN';

      if (isInvalidPin) {
        errorMessage = 'Incorrect 4-digit PIN. Please ask the customer.';
      } else {
        errorMessage = err.response?.data?.message || err.message || 'Failed to start job';
      }

      setActiveBannerAlert(errorMessage);
      return {
        success: false,
        message: errorMessage,
        errorCode: err.response?.data?.error,
      };
    }
  };

  const addSubServiceToJob = async (
    jobId: string,
    subServiceId: string,
    quantity: number
  ): Promise<{ success: boolean; message: string }> => {
    if (!activeJob) {
      return { success: false, message: 'No active job found.' };
    }

    let foundSubService: any = null;
    for (const cat of services) {
      const match = cat.subServices?.find((s) => s.id === subServiceId);
      if (match) {
        foundSubService = match;
        break;
      }
      if (cat.id === subServiceId || cat.defaultSubServiceId === subServiceId) {
        foundSubService = {
          id: cat.defaultSubServiceId || cat.id,
          name: cat.name,
          price: cat.basePrice,
        };
        break;
      }
    }

    if (!foundSubService) {
      return { success: false, message: 'Sub-service not found in catalog.' };
    }

    const addedAmount = foundSubService.price * quantity;
    const newPrice = Math.round((activeJob.price + addedAmount) * 100) / 100;
    const newCommission = Math.round(newPrice * 0.15 * 100) / 100;
    const newNetPayout = Math.round((newPrice - newCommission) * 100) / 100;

    const existingSub = activeJob.subServices || [];
    const updatedSubServices = [
      ...existingSub,
      {
        subServiceId,
        name: foundSubService.name,
        quantity,
        price: foundSubService.price,
      },
    ];

    setActiveJob({
      ...activeJob,
      price: newPrice,
      totalAmount: newPrice,
      commission: newCommission,
      netPayout: newNetPayout,
      subServices: updatedSubServices,
    });

    setActiveBannerAlert(`Added +₹${addedAmount} (${foundSubService.name}) to #${activeJob.jobId}`);

    // End-to-end Backend Upsell Sub-Service (POST /workers/bookings/{bookingId}/add-sub-service)
    try {
      const bId = resolveBookingUuid(activeJob.bookingId, activeJob.id);
      await workerApiService.addSubService(bId, subServiceId, quantity);
    } catch (err) {
      console.warn('[AppContext] addSubService backend sync notice:', err);
    }

    return {
      success: true,
      message: `Successfully added ${foundSubService.name} (x${quantity}) to the booking.`,
    };
  };

  const updateJobStatus = async (newStatus: JobStatus): Promise<void> => {
    if (!activeJob) throw new Error('No active booking selected.');

    const bId = resolveBookingUuid(activeJob.bookingId, activeJob.id);
    // Always confirm the backend transition FIRST. Previously the UI switched to
    // travelling while an unawaited API call could fail (401/403/409/500) silently.
    // A customer then remained on STANDBY while the worker believed travel had started.
    // Scheduled bookings NEVER start live GPS tracking or ON_THE_WAY travel tracking sessions.
    const isScheduledActiveJob =
      activeJob.bookingType === 'SCHEDULED' ||
      String(activeJob.bookingType || '').trim().toUpperCase() === 'SCHEDULED' ||
      (!activeJob.bookingType && Boolean(activeJob.scheduledAt));
    if (newStatus === 'travelling' && activeJob.bookingType === 'SCHEDULED') {
      throw new Error('Live travel tracking is disabled for scheduled bookings.');
    }
    if (newStatus === 'travelling' && isScheduledActiveJob) {
      throw new Error('Live travel tracking is disabled for scheduled bookings.');
    }

    if (newStatus === 'travelling' && activeJob.status !== 'travelling') {
      const assignedMatchesWorker =
        !activeJob.workerId ||
        (!worker.id && !worker.userId) ||
        activeJob.workerId === worker.id ||
        activeJob.workerId === worker.userId;
      if (!assignedMatchesWorker) {
        throw new Error('This booking is not assigned to your account.');
      }
      await workerApiService.startTravelling(bId);
    }

    // Arrival is a server decision (it checks the partner's GPS against the saved address and issues the customer's
    // PIN). Confirm it BEFORE changing local state, and keep live tracking running until it is confirmed: the
    // server needs a fresh fix to accept the arrival. Errors propagate so the screen can show the reason.
    if (newStatus === 'arrived' && activeJob.status !== 'arrived') {
      await workerApiService.arriveAtCustomer(bId);
      await workerTrackingLifecycle.stopTracking(bId, 'ARRIVED', false);
    }

    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const updatedTimeline = { ...activeJob.timeline };
    if (newStatus === 'travelling') updatedTimeline.travellingAt = nowTime;
    if (newStatus === 'arrived') updatedTimeline.arrivedAt = nowTime;
    if (newStatus === 'started') updatedTimeline.startedAt = nowTime;
    setActiveJob({ ...activeJob, status: newStatus, timeline: updatedTimeline });

    if (newStatus === 'travelling' && activeJob.bookingType !== 'SCHEDULED' && !isScheduledActiveJob) {
      // Server has accepted ON_THE_WAY. GPS can still be refused by Android permissions;
      // keep the real booking status and expose the GPS problem instead of pretending LIVE.
      const custLat = (activeJob as any)?.customerLat ?? activeJob.location?.latitude;
      const custLng = (activeJob as any)?.customerLng ?? activeJob.location?.longitude;
      const lat = Number(custLat);
      const lng = Number(custLng);
      const customerLoc = Number.isFinite(lat) && Number.isFinite(lng)
        ? { lat, lng }
        : undefined;
      try {
        const gps = await workerTrackingLifecycle.startTravelTracking(bId, undefined, undefined, customerLoc, activeJob.bookingType);
        if (gps.state === 'PERMISSION_DENIED' || gps.state === 'GPS_DISABLED' || gps.state === 'AUTH_REQUIRED') {
          setActiveBannerAlert(gps.message || 'GPS sharing is not active. Open Live Navigation to fix location access.');
        }
      } catch (e: any) {
        console.warn('[AppContext] GPS startup failed:', e?.message);
        setActiveBannerAlert('Trip started but GPS sharing failed. Open Live Navigation to retry.');
      }
    }
  };

  const completeActiveJob = async (completionData: {
    beforeImageUri?: string;
    afterImageUri?: string;
    customerSignatureUri?: string;
    notes?: string;
  }) => {
    if (!activeJob) return;

    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const bId = resolveBookingUuid(activeJob.bookingId, activeJob.id);

    // End-to-end Backend Job Complete (POST /workers/bookings/{bookingId}/complete)
    // The proof photos are uploaded for real. A failed upload stops the completion with a clear message: it is no
    // longer swallowed, which used to let a job "complete" with no evidence stored at all.
    try {
      if (completionData.beforeImageUri) {
        await workerApiService.uploadJobProof(bId, completionData.beforeImageUri, 'before');
      }
      if (completionData.afterImageUri) {
        await workerApiService.uploadJobProof(bId, completionData.afterImageUri, 'after');
      }
    } catch (err: any) {
      console.warn('[AppContext] job proof upload failed:', err?.message);
      throw new Error("We couldn't upload your photos. Check your connection and try again.");
    }
    // The server decides whether the job is complete. Nothing local (status, earnings, wallet) changes until it
    // agrees; a refusal is thrown to the completion screen. If only the response was lost, the booking already
    // reads COMPLETED, so a retry does not get stuck.
    try {
      await workerApiService.completeBooking(bId);
    } catch (err: any) {
      const current = await workerApiService.getBookingDetails(bId);
      if (current?.status !== 'COMPLETED') {
        throw new Error(err?.response?.data?.message || err?.message || 'The server did not complete this job.');
      }
    }
    workerTrackingLifecycle.stopTracking(bId);

    const finishedJob: Job = {
      ...activeJob,
      status: 'completed',
      timeline: {
        ...activeJob.timeline,
        completedAt: nowTime,
      },
      completionData: {
        ...completionData,
        completedAt: `Today, ${nowTime}`,
      },
    };

    // Update completed jobs
    setCompletedJobs((prev) => [finishedJob, ...prev]);

    // Update worker stats
    setWorker((prev) => ({
      ...prev,
      completedJobsCount: prev.completedJobsCount + 1,
    }));

    // No wallet credit, transaction or earnings figure is made up here. The old code added the estimated payout to
    // the wallet balance and invented a transaction with a random "TXN-" id. Payments are still pending, so the
    // wallet and earnings shown come only from the backend, refreshed below.

    // Clear active job in memory and persistent storage
    setActiveJob(null);
    storageService.clearActiveJob();
    alertFeedbackService.playSuccessFeedback();

    addNotification({
      title: '✅ Job completed',
      body: `Booking #${activeJob.jobId} is complete. Your earnings appear once it is settled.`,
      type: 'job',
      jobId: activeJob.id,
    });

    setActiveBannerAlert('🎉 Job completed. Your earnings update once it is settled.');
    void fetchEarningsOverview();
  };

  const fetchEarningsOverview = async () => {
    try {
      // End-to-end Backend Earnings Overview (GET /workers/earnings)
      const data = await workerApiService.getEarnings();
      if (data) {
        setEarnings((prev) => ({
          ...prev,
          daily: {
            ...prev.daily,
            totalGross: data.totalEarnings || prev.daily.totalGross,
            totalEarnings: data.totalEarnings,
            commission: data.totalCommissionPaid || prev.daily.commission,
            totalCommissionPaid: data.totalCommissionPaid,
            netPayout: data.netPayout || prev.daily.netPayout,
            completedJobs: data.completedBookingsCount || prev.daily.completedJobs,
            completedBookingsCount: data.completedBookingsCount,
          },
        }));
      }
      return data;
    } catch (err) {
      console.warn('[AppContext] fetchEarningsOverview notice:', err);
      return null;
    }
  };

  const withdrawFromWallet = (amount: number): { success: boolean; message: string } => {
    if (amount <= 0) {
      return { success: false, message: 'Please enter a valid amount' };
    }
    if (amount > wallet.availableBalance) {
      return { success: false, message: 'Amount exceeds available balance' };
    }

    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setWallet((prev) => ({
      ...prev,
      availableBalance: prev.availableBalance - amount,
      withdrawnAmount: prev.withdrawnAmount + amount,
      transactions: [
        {
          id: `tx-${Date.now()}`,
          transactionId: `TXN-${Math.floor(1000000 + Math.random() * 9000000)}`,
          title: `Withdrawal to ${bankDetails.bankName} (****${bankDetails.accountNumber.slice(-4)})`,
          type: 'payout',
          amount,
          date: 'Today',
          time: nowTime,
          status: 'success',
          paymentMethod: 'Instant IMPS Payout',
        },
        ...prev.transactions,
      ],
    }));

    addNotification({
      title: '🏦 Withdrawal Processed',
      body: `₹${amount} has been transferred to your ${bankDetails.bankName} account.`,
      type: 'payment',
    });

    return { success: true, message: `₹${amount} successfully transferred to your bank account.` };
  };

  const markNotificationAsRead = (id: string) => {
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, isRead: true } : n))
    );
  };

  const markAllNotificationsAsRead = () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
  };

  const updateSettings = (updates: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...updates }));
  };

  const logout = () => {
    webSocketService.disconnect();
    workerTrackingLifecycle.stopAll();
    storageService.clearAuthSession();
    storageService.clearActiveJob();
    storageService.saveDutyStatus(false);
    apiClient.clearSession();
    claimedBookingIdsRef.current.clear();
    setEligibility(null);
    setWorkingPincodes([]);
    setWorker(INITIAL_WORKER_PROFILE);
    setActiveJob(null);
    setJobRequests([]);
    setIsAuthenticated(false);
  };

  // The saved account is missing on the server: drop its cached data and ask for a new OTP sign-in.
  useEffect(
    () =>
      apiClient.onSessionInvalid(() => {
        logout();
        webSocketService.disconnect();
        storageService.saveDutyStatus(false);
        setWorker(INITIAL_WORKER_PROFILE);
        setWorkingPincodes([]);
        setActiveJob(null);
        setJobRequests([]);
        router.replace('/login');
        Alert.alert('Sign In Again', 'Your account was not found on the server. Please sign in again.');
      }),
    []
  );

  const unreadNotificationsCount = notifications.filter((n) => !n.isRead).length;

  return (
    <AppContext.Provider
      value={{
        isAuthenticated,
        setIsAuthenticated,
        worker,
        fetchWorkerProfile,
        updateWorkerProfile,
        logout,
        services,
        servicesLoading,
        servicesError,
        refreshServicesCatalog: fetchServicesCatalog,
        workingPincodes,
        updateWorkingPincodes,
        toggleServiceSelection,
        updateAvailability,
        toggleOnlineStatus,
        eligibility,
        refreshEligibility,
        weeklySchedule,
        dateAvailability,
        availabilityError,
        slotsError,
        timeOffList,
        todaySchedule,
        upcomingSchedule,
        fetchAvailabilityData,
        saveWeeklySchedule,
        saveDateAvailability,
        addWorkerTimeOff,
        deleteWorkerTimeOff,
        fetchSchedules,
        allScheduleSlots,
        fetchAllScheduleSlots,
        updateSlotStatus,
        setSlotAvailability,
        documents,
        uploadDocument,
        submitKycRegistration,
        bankDetails,
        updateBankDetails,
        jobRequests,
        jobRequestsLoading,
        jobRequestsError,
        fetchJobRequests,
        activeJob,
        completedJobs,
        acceptJob,
        rejectJob,
        updateJobStatus,
        verifyJobPin,
        addSubServiceToJob,
        requestBookingExtension: async (bookingId, additionalMinutes, reason) => {
          const bId = resolveBookingUuid(bookingId);
          try {
            const extension = await workerApiService.requestBookingExtension(
              bId,
              additionalMinutes,
              reason
            );
            setActiveJob((prev) =>
              prev && resolveBookingUuid(prev.bookingId, prev.id) === bId
                ? {
                    ...prev,
                    pendingExtension: extension?.status === 'PENDING' ? extension : prev.pendingExtension,
                    extensions: [
                      extension,
                      ...(prev.extensions || []).filter((e) => e.extensionId !== extension?.extensionId),
                    ],
                  }
                : prev
            );
            return {
              success: true,
              message: 'Extension request sent to customer for approval.',
              extension,
            };
          } catch (err: any) {
            const isConflict = Boolean(
              err?.isScheduleConflict ||
                err?.code === 'SCHEDULE_CONFLICT' ||
                err?.status === 409 ||
                err?.response?.status === 409
            );
            return {
              success: false,
              message:
                err?.response?.data?.message ||
                err?.message ||
                'Unable to request additional time.',
              isConflict,
            };
          }
        },
        refreshActiveBookingExtensions: async (bookingId) => {
          const bId = resolveBookingUuid(bookingId);
          try {
            const [fresh, extensions] = await Promise.all([
              workerApiService.getBookingDetails(bId).catch(() => null),
              workerApiService.getBookingExtensions(bId).catch(() => []),
            ]);
            setActiveJob((prev) => {
              if (!prev || resolveBookingUuid(prev.bookingId, prev.id) !== bId) return prev;
              const mapped = fresh ? mapBackendBookingToJob(fresh) : null;
              const pending =
                extensions.find((e: any) => e?.status === 'PENDING') ||
                mapped?.pendingExtension ||
                null;
              return {
                ...prev,
                ...(mapped
                  ? {
                      confirmedDurationMinutes: mapped.confirmedDurationMinutes ?? prev.confirmedDurationMinutes,
                      extendedDurationMinutes: mapped.extendedDurationMinutes ?? prev.extendedDurationMinutes,
                      estimatedDuration: mapped.estimatedDuration || prev.estimatedDuration,
                      expectedCompletionAt: mapped.expectedCompletionAt ?? prev.expectedCompletionAt,
                      scheduledEndAt: mapped.scheduledEndAt ?? prev.scheduledEndAt,
                      netPayout: mapped.netPayout ?? prev.netPayout,
                      totalAmount: mapped.totalAmount ?? prev.totalAmount,
                    }
                  : {}),
                pendingExtension: pending,
                extensions: extensions.length > 0 ? extensions : mapped?.extensions ?? prev.extensions,
              };
            });
          } catch {
            // Silent background refresh
          }
        },
        workerLocation,
        locationData,
        gpsStatus,
        refreshLocation,
        dashboardMetrics: {
          todayJobs: (jobRequests.length > 0 ? jobRequests.length : 0) + completedJobs.length + (activeJob ? 1 : 0),
          todayEarnings: earnings?.daily?.netPayout ?? 0,
          completedJobs: worker.completedJobsCount || completedJobs.length,
          pendingRequests: jobRequests.length,
          activeJobs: activeJob ? 1 : 0,
          averageRating: typeof worker.rating === 'number' ? worker.rating : 4.9,
        },
        completeActiveJob,
        setActiveJobDirectly: setActiveJob,
        earnings,
        wallet,
        fetchEarningsOverview,
        withdrawFromWallet,
        reviewsOverview,
        notifications,
        unreadNotificationsCount,
        markNotificationAsRead,
        markAllNotificationsAsRead,
        addNotification,
        settings,
        updateSettings,
        activeBannerAlert,
        dismissBannerAlert: () => setActiveBannerAlert(null),
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
