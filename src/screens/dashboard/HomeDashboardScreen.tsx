import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  RefreshControl,
  Alert,
  Linking,
  TouchableOpacity,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useAppNavigation as useNavigation } from '../../navigation/useAppNavigation';
import { colors } from '../../theme/colors';
import { borderRadius, shadows, spacing } from '../../theme/spacing';
import { typography } from '../../theme/typography';
import { useApp } from '../../state/AppContext';
import { resolveBookingUuid } from '../../utils/uuid';
import { openTurnByTurnNavigation } from '../../utils/navigationHelper';
import { locationService } from '../../services/locationService';
import { describeAvailability, headerLocationText } from '../../services/workerEligibility';
import { Job, JobStatus } from '../../types';

import { PartnerHeader } from '../../components/PartnerHeader';
import { AvailabilityToggle } from '../../components/AvailabilityToggle';
import { EarningsSummaryCard } from '../../components/EarningsSummaryCard';
import { ActiveJobCard } from '../../components/ActiveJobCard';
import { BookingRequestCard } from '../../components/BookingRequestCard';
import { ScheduledBookingCard } from '../../components/ScheduledBookingCard';
import { SectionHeader } from '../../components/SectionHeader';

const WORKER_NEXT_STEP: Record<JobStatus, string> = {
  requested: 'Review this customer request',
  accepted: 'Open the job and tap Start Travelling',
  travelling: 'Follow the route to the customer',
  arrived: 'Ask the customer for their service PIN',
  started: 'Complete the service when finished',
  completed: 'Review your completed booking',
  cancelled: 'Check your other bookings',
};

export const HomeDashboardScreen: React.FC = () => {
  const navigation = useNavigation();
  const {
    isAuthenticated,
    worker,
    toggleOnlineStatus,
    jobRequests,
    jobRequestsError,
    activeJob,
    unreadNotificationsCount,
    acceptJob,
    rejectJob,
    activeBannerAlert,
    dismissBannerAlert,
    todaySchedule,
    allScheduleSlots = [],
    fetchSchedules,
    fetchAllScheduleSlots,
    fetchJobRequests,
    locationData,
    refreshLocation,
    dashboardMetrics,
    eligibility,
    refreshEligibility,
  } = useApp();

  const [refreshing, setRefreshing] = useState(false);
  const [acceptingJobId, setAcceptingJobId] = useState<string | null>(null);

  // Everything about availability on this screen comes from the BACKEND's eligibility verdict. A flag cached on the
  // phone, or a comparison of IDs, never decides "Online" or "Complete setup".
  const availability = describeAvailability(eligibility);
  const isOnline = availability.switchOn;
  const SETUP_CODES = ['KYC_NOT_VERIFIED', 'NO_SERVICES', 'NO_WORKING_PINCODES', 'ACCOUNT_BLOCKED'];
  const setupMissing = availability.missing.filter((m) => SETUP_CODES.includes(m.code));
  const needsPartnerSetup = setupMissing.length > 0;

  const handleAvailabilityAction = useCallback(
    async (kind: 'ENABLE_LOCATION' | 'COMPLETE_SETUP') => {
      if (kind === 'COMPLETE_SETUP') {
        const codes = new Set(availability.missing.map((m) => m.code));
        if (!codes.has('KYC_NOT_VERIFIED') && !codes.has('ACCOUNT_BLOCKED') && codes.has('NO_WORKING_PINCODES')) {
          navigation.navigate('AvailabilitySetup', { isOnboarding: false });
          return;
        }
        if (!codes.has('KYC_NOT_VERIFIED') && !codes.has('ACCOUNT_BLOCKED') && codes.has('NO_SERVICES')) {
          navigation.navigate('ServiceSelection', { isOnboarding: false });
          return;
        }
        navigation.navigate('CreateAccount', { phoneNumber: worker.phone || '' });
        return;
      }
      // ENABLE_LOCATION: show the system prompt when possible; if it was refused for good, open device settings.
      const granted = await locationService.requestPermission().catch(() => false);
      if (!granted) {
        await Linking.openSettings().catch(() => {});
      }
      await refreshLocation().catch(() => {});
      await refreshEligibility();
    },
    [navigation, worker.phone, refreshLocation, refreshEligibility]
  );

  // The fetchers are new functions on every provider render, so depending on them here
  // would re-run the effect after each fetch and request continuously. Refresh once per focus.
  const fetchersRef = useRef({ fetchJobRequests, fetchAllScheduleSlots });
  useEffect(() => {
    fetchersRef.current = { fetchJobRequests, fetchAllScheduleSlots };
  });

  useFocusEffect(
    useCallback(() => {
      fetchersRef.current.fetchJobRequests().catch(() => {});
      fetchersRef.current.fetchAllScheduleSlots?.().catch(() => {});
    }, [])
  );

  const openActiveJob = (job: Job) => {
    const bookingId = resolveBookingUuid(job.bookingId, job.id);
    navigation.navigate('ActiveJob', {
      job: { ...job, bookingId },
      bookingId,
    });
  };

  const handleCardAccept = async (job: Job) => {
    const bookingId = resolveBookingUuid(job.bookingId, job.id);
    if (acceptingJobId) return;
    setAcceptingJobId(bookingId);
    try {
      await acceptJob(bookingId);
      navigation.navigate('ActiveJob', {
        job: { ...job, id: bookingId, bookingId, status: 'accepted' },
        bookingId,
      });
    } catch (err: any) {
      Alert.alert(
        err?.status === 409 || err?.isConflict ? 'Booking already taken' : 'Unable to accept booking',
        err?.status === 409 || err?.isConflict
          ? 'Another worker accepted this booking. Check for new requests.'
          : (err?.message || 'Please try again.')
      );
    } finally {
      setAcceptingJobId(null);
    }
  };

  const handleCardReject = (job: Job) => {
    rejectJob(job.id, 'Partner declined');
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        fetchJobRequests().catch(() => {}),
        typeof fetchAllScheduleSlots === 'function'
          ? fetchAllScheduleSlots().catch(() => {})
          : fetchSchedules().catch(() => {}),
        refreshLocation().catch(() => {}),
        refreshEligibility().catch(() => {}),
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  const upcomingScheduledList = (allScheduleSlots.length > 0
    ? allScheduleSlots
    : (todaySchedule?.schedule || []))
    .filter((slot: any) => slot.status !== 'COMPLETED' && slot.status !== 'CANCELLED')
    .slice(0, 2);

  const requestsCount = jobRequests.length;
  const actionTitle = requestsCount > 0 ? 'New booking requests'
    : isOnline ? 'Ready for new bookings' : 'Go online to get bookings';
  const actionDescription = requestsCount > 0
    ? (requestsCount === 1 ? '1 request is waiting for your response.' : String(requestsCount) + ' requests are waiting for your response.')
    : isOnline
      ? 'Keep this app running and check that your services are selected and location is enabled.'
      : 'Switch on availability above when you are ready to work.';

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <StatusBar style="dark" />
      <PartnerHeader
        partnerName={worker.name || 'Service Partner'}
        avatarUrl={worker.photoUri}
        isVerified={worker.isVerified === true}
        locality={headerLocationText(eligibility, locationData.locality)}
        isOnline={eligibility?.readyForBookings === true}
        unreadCount={unreadNotificationsCount}
        onPressNotifications={() => navigation.navigate('Notifications')}
        onPressProfile={() => navigation.navigate('MainTabs', { screen: 'ProfileTab' })}
      />

      {activeBannerAlert ? (
        <View style={styles.toastBanner}>
          <Ionicons name="notifications-outline" size={18} color={colors.primary} />
          <Text style={styles.toastText} numberOfLines={2}>{activeBannerAlert}</Text>
          <TouchableOpacity
            onPress={dismissBannerAlert}
            accessibilityRole="button"
            accessibilityLabel="Dismiss notification"
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <Ionicons name="close" size={20} color={colors.textSecondary} />
          </TouchableOpacity>
        </View>
      ) : null}

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            colors={[colors.primary]}
            tintColor={colors.primary}
          />
        }
      >
        <Text style={styles.pageHeading}>Your work today</Text>
        <Text style={styles.pageSubtitle}>Go online, accept a booking, and follow each step.</Text>

        {!isAuthenticated ? (
          <View style={[styles.setupBannerCard, styles.sectionSpacing]}>
            <View style={styles.setupBannerHeader}>
              <View style={styles.setupBannerIconBox}>
                <Ionicons name="shield-checkmark-outline" size={20} color={colors.warning} />
              </View>
              <View style={styles.setupBannerTextWrap}>
                <Text style={styles.setupBannerTitle}>Sign In with OTP to Start</Text>
                <Text style={styles.setupBannerDesc}>
                  Verify your mobile number via OTP to set up your partner profile and accept jobs.
                </Text>
              </View>
            </View>
            <TouchableOpacity
              style={styles.setupBannerButton}
              activeOpacity={0.85}
              onPress={() => navigation.navigate('Login')}
            >
              <Text style={styles.setupBannerButtonText}>Sign In with OTP</Text>
              <Ionicons name="arrow-forward" size={16} color={colors.textInverse} />
            </TouchableOpacity>
          </View>
        ) : needsPartnerSetup ? (
          <View style={[styles.setupBannerCard, styles.sectionSpacing]}>
            <View style={styles.setupBannerHeader}>
              <View style={styles.setupBannerIconBox}>
                <Ionicons name="shield-checkmark-outline" size={20} color={colors.warning} />
              </View>
              <View style={styles.setupBannerTextWrap}>
                <Text style={styles.setupBannerTitle}>Finish your partner setup</Text>
                <Text style={styles.setupBannerDesc}>
                  {setupMissing.map((m) => m.message).join(' ')}
                </Text>
              </View>
            </View>
            <TouchableOpacity
              style={styles.setupBannerButton}
              activeOpacity={0.85}
              onPress={() =>
                navigation.navigate('CreateAccount', {
                  phoneNumber: worker.phone || '',
                })
              }
            >
              <Text style={styles.setupBannerButtonText}>Complete Partner Setup</Text>
              <Ionicons name="arrow-forward" size={16} color={colors.textInverse} />
            </TouchableOpacity>
          </View>
        ) : null}

        {/* 2. Availability Switch (Online / Offline) */}
        <AvailabilityToggle
          view={availability}
          onToggle={toggleOnlineStatus}
          style={styles.sectionSpacing}
        />
        {availability.action ? (
          // The fix for whatever the backend says is missing ("Enable location" / "Complete setup"). It sits beside the
          // availability card, which keeps the switch as that card's only touch target.
          <TouchableOpacity
            style={[styles.setupBannerButton, styles.sectionSpacing, { alignSelf: 'flex-start' }]}
            activeOpacity={0.85}
            onPress={() => void handleAvailabilityAction(availability.action!.kind)}
            accessibilityRole="button"
            accessibilityLabel={availability.action.label}
          >
            <Text style={styles.setupBannerButtonText}>{availability.action.label}</Text>
            <Ionicons name="arrow-forward" size={16} color={colors.textInverse} />
          </TouchableOpacity>
        ) : null}

        {activeJob ? (
          <View style={styles.sectionSpacing}>
            <View style={styles.nextStepCard}>
              <View style={styles.stepIcon}>
                <Ionicons name="arrow-forward" size={20} color={colors.primary} />
              </View>
              <View style={styles.nextStepBody}>
                <Text style={styles.nextStepEyebrow}>YOUR NEXT STEP</Text>
                <Text style={styles.nextStepTitle}>
                  {activeJob.status === 'accepted' && activeJob.bookingType === 'SCHEDULED'
                    ? 'Arrive at the scheduled appointment and tap I Have Arrived'
                    : WORKER_NEXT_STEP[activeJob.status]}
                </Text>
                <Text style={styles.nextStepDetail}>Tap the current job below to continue.</Text>
              </View>
            </View>
            <ActiveJobCard
              job={activeJob}
              onPress={() => openActiveJob(activeJob)}
              onPressNavigate={() => {
                const scheduledJob =
                  activeJob.bookingType === 'SCHEDULED' ||
                  String(activeJob.bookingType || '').trim().toUpperCase() === 'SCHEDULED';
                if (activeJob.status === 'travelling' && !scheduledJob) {
                  const bookingId = resolveBookingUuid(activeJob.bookingId, activeJob.id);
                  navigation.navigate('NavigationTracking', { job: { ...activeJob, bookingId } });
                } else if (
                  (activeJob.location?.latitude && activeJob.location?.longitude) ||
                  activeJob.location?.address
                ) {
                  openTurnByTurnNavigation({
                    latitude: activeJob.location.latitude,
                    longitude: activeJob.location.longitude,
                    label: activeJob.customer?.name || 'Customer location',
                    address: activeJob.location.address,
                  });
                } else {
                  openActiveJob(activeJob);
                }
              }}
            />
          </View>
        ) : (
          <View style={[styles.nextStepCard, styles.sectionSpacing]}>
            <View style={[styles.stepIcon, !isOnline && styles.offlineIcon]}>
              <Ionicons
                name={requestsCount > 0 ? 'notifications-outline' : isOnline ? 'checkmark-circle-outline' : 'power-outline'}
                size={21}
                color={isOnline ? colors.primary : colors.textSecondary}
              />
            </View>
            <View style={styles.nextStepBody}>
              <Text style={styles.nextStepEyebrow}>WHAT TO DO NEXT</Text>
              <Text style={styles.nextStepTitle}>{actionTitle}</Text>
              <Text style={styles.nextStepDetail}>{actionDescription}</Text>
              {requestsCount > 0 ? (
                <TouchableOpacity
                  style={styles.primaryAction}
                  onPress={() => navigation.navigate('JobRequests')}
                  accessibilityRole="button"
                  accessibilityLabel="Review new booking requests"
                >
                  <Text style={styles.primaryActionText}>View requests</Text>
                  <Ionicons name="arrow-forward" size={17} color={colors.textInverse} />
                </TouchableOpacity>
              ) : null}
            </View>
          </View>
        )}

        <View style={styles.section}>
          <SectionHeader
            title="New requests"
            subtitle={requestsCount > 0
              ? (requestsCount === 1 ? '1 booking needs a response' : String(requestsCount) + ' bookings need a response')
              : 'Bookings sent to you appear here'}
            badge={requestsCount > 0 ? requestsCount : undefined}
            actionText={requestsCount > 0 ? 'View all' : undefined}
            onAction={() => navigation.navigate('JobRequests')}
          />
          {requestsCount > 0 ? jobRequests.slice(0, 2).map((job) => (
            <BookingRequestCard
              key={job.bookingId || job.id}
              job={job}
              isAccepting={acceptingJobId === resolveBookingUuid(job.bookingId, job.id)}
              onAccept={handleCardAccept}
              onReject={handleCardReject}
            />
          )) : jobRequestsError ? (
            <View style={styles.simpleEmpty}>
              <Ionicons name="alert-circle-outline" size={24} color={colors.danger} />
              <View style={styles.emptyBody}>
                <Text style={styles.emptyTitle}>Could not load booking requests</Text>
                <Text style={styles.emptySubtext}>
                  {jobRequestsError.status ? `HTTP ${jobRequestsError.status}: ` : ''}
                  {jobRequestsError.message}
                </Text>
                <TouchableOpacity
                  style={[styles.primaryAction, { marginTop: spacing.sm }]}
                  onPress={() => { void fetchJobRequests(); }}
                  accessibilityRole="button"
                  accessibilityLabel="Retry loading booking requests"
                >
                  <Text style={styles.primaryActionText}>Retry</Text>
                  <Ionicons name="reload-outline" size={16} color={colors.textInverse} />
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            <View style={styles.simpleEmpty}>
              <Ionicons name="mail-open-outline" size={24} color={colors.textSecondary} />
              <View style={styles.emptyBody}>
                <Text style={styles.emptyTitle}>No requests right now</Text>
                <Text style={styles.emptySubtext}>
                  {isOnline ? 'You can keep this screen open while waiting.' : 'Go online above to receive new requests.'}
                </Text>
              </View>
            </View>
          )}
        </View>

        <View style={styles.section}>
          <SectionHeader
            title="Upcoming bookings"
            subtitle="Your next scheduled service visits"
            actionText="See schedule"
            onAction={() => navigation.navigate('MainTabs', { screen: 'SlotsTab' })}
          />
          {upcomingScheduledList.length > 0 ? upcomingScheduledList.map((slot: any, index: number) => {
            const time = slot.timeSlot || slot.timeWindow || slot.scheduledAt || 'Time to confirm';
            const date = slot.scheduledDate || (slot.scheduledAt ? slot.scheduledAt.split('T')[0] : 'Date to confirm');
            return (
              <ScheduledBookingCard
                key={slot.bookingId || 'schedule-' + index}
                bookingId={slot.bookingId || 'schedule-' + index}
                serviceName={slot.serviceName || slot.service?.name || 'Scheduled service'}
                customerName={slot.customerName || slot.user?.fullName}
                scheduledTime={time}
                scheduledDate={date}
                locality={slot.address || slot.locality || slot.customerAddress || 'Address to confirm'}
                durationMins={slot.durationMinutes || slot.durationMins || 60}
                status={slot.status || 'CONFIRMED'}
                payoutAmount={slot.workerPayout ?? slot.payoutAmount ?? slot.totalAmount ?? slot.price}
                onPress={() => navigation.navigate('MainTabs', { screen: 'SlotsTab' })}
              />
            );
          }) : (
            <View style={styles.simpleEmpty}>
              <Ionicons name="calendar-outline" size={24} color={colors.textSecondary} />
              <View style={styles.emptyBody}>
                <Text style={styles.emptyTitle}>Nothing scheduled yet</Text>
                <Text style={styles.emptySubtext}>Your upcoming bookings will show here.</Text>
              </View>
            </View>
          )}
        </View>

        <View style={styles.section}>
          <SectionHeader title="Today's summary" subtitle="Your work and earnings" />
          <EarningsSummaryCard
            todayEarnings={dashboardMetrics.todayEarnings || 0}
            completedJobsCount={dashboardMetrics.completedJobs || 0}
            activeJobsCount={activeJob ? 1 : 0}
            pendingRequestsCount={requestsCount}
            onPressViewDetails={() => navigation.navigate('MainTabs', { screen: 'EarningsTab' })}
            onPressCompletedJobs={() => navigation.navigate('MainTabs', { screen: 'JobsTab' })}
            onPressActiveJobs={() => { if (activeJob) openActiveJob(activeJob); }}
            onPressIncomingRequests={() => navigation.navigate('JobRequests')}
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  pageHeading: {
    fontSize: 24,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  pageSubtitle: {
    fontSize: 13,
    lineHeight: 20,
    color: colors.textSecondary,
    marginTop: spacing.xs,
    marginBottom: spacing.lg,
  },
  sectionSpacing: {
    marginBottom: spacing.lg,
  },
  section: {
    marginBottom: spacing.lg,
  },
  nextStepCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: colors.surface,
    borderRadius: borderRadius.lg,
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadows.sm,
  },
  stepIcon: {
    height: 40,
    width: 40,
    borderRadius: borderRadius.md,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.md,
  },
  offlineIcon: {
    backgroundColor: colors.surfaceAlt,
  },
  nextStepBody: {
    flex: 1,
    minWidth: 0,
  },
  nextStepEyebrow: {
    fontSize: 12,
    letterSpacing: 0.2,
    fontWeight: '700',
    color: colors.primary,
    marginBottom: spacing.xs,
  },
  nextStepTitle: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  nextStepDetail: {
    fontSize: 13,
    color: colors.textSecondary,
    lineHeight: 19,
    marginTop: spacing.xs,
  },
  primaryAction: {
    minHeight: 48,
    borderRadius: borderRadius.md,
    backgroundColor: colors.primary,
    marginTop: spacing.md,
    paddingHorizontal: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  primaryActionText: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textInverse,
  },
  simpleEmpty: {
    minHeight: 76,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: borderRadius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  emptyBody: {
    flex: 1,
    marginLeft: spacing.md,
  },
  emptyTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  emptySubtext: {
    fontSize: 12,
    lineHeight: 18,
    marginTop: spacing.xs,
    color: colors.textSecondary,
  },
  toastBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.secondary,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  toastText: {
    flex: 1,
    fontSize: 13,
    color: colors.textPrimary,
    marginHorizontal: spacing.sm,
  },
  setupBannerCard: {
    backgroundColor: colors.surface,
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    borderColor: colors.warning,
    padding: spacing.md,
    ...shadows.sm,
  },
  setupBannerHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: spacing.md,
  },
  setupBannerIconBox: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.warningLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.sm,
  },
  setupBannerTextWrap: {
    flex: 1,
  },
  setupBannerTitle: {
    fontSize: typography.fontSize.md,
    fontFamily: typography.fontFamily.bold,
    color: colors.textPrimary,
    marginBottom: 2,
  },
  setupBannerDesc: {
    fontSize: typography.fontSize.xs,
    fontFamily: typography.fontFamily.regular,
    color: colors.textSecondary,
    lineHeight: 18,
  },
  setupBannerButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
    borderRadius: borderRadius.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    gap: 6,
  },
  setupBannerButtonText: {
    fontSize: typography.fontSize.sm,
    fontFamily: typography.fontFamily.semiBold,
    color: colors.textInverse,
  },
});

export default HomeDashboardScreen;
