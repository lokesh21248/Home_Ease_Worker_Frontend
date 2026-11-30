import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  RefreshControl,
  Alert,
  TouchableOpacity,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useAppNavigation as useNavigation } from '../../navigation/useAppNavigation';
import { colors } from '../../theme/colors';
import { borderRadius, shadows, spacing } from '../../theme/spacing';
import { useApp } from '../../state/AppContext';
import { resolveBookingUuid } from '../../utils/uuid';
import { openTurnByTurnNavigation } from '../../utils/navigationHelper';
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
    worker,
    toggleOnlineStatus,
    jobRequests,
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
  } = useApp();

  const [refreshing, setRefreshing] = useState(false);
  const [acceptingJobId, setAcceptingJobId] = useState<string | null>(null);
  const isOnline = worker.availability.isOnline;

  useFocusEffect(
    useCallback(() => {
      fetchJobRequests().catch(() => {});
      if (typeof fetchAllScheduleSlots === 'function') {
        fetchAllScheduleSlots().catch(() => {});
      }
    }, [fetchJobRequests, fetchAllScheduleSlots])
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
      ? 'Keep this app running and check that your services and pincodes are selected.'
      : 'Switch on availability above when you are ready to work.';

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <StatusBar style="dark" />
      <PartnerHeader
        partnerName={worker.name || 'Service Partner'}
        avatarUrl={worker.photoUri}
        isVerified={worker.isVerified === true}
        locality={locationData.locality || 'Location not available'}
        isOnline={isOnline}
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

        <AvailabilityToggle
          isOnline={isOnline}
          onToggle={toggleOnlineStatus}
          style={styles.sectionSpacing}
        />

        {activeJob ? (
          <View style={styles.sectionSpacing}>
            <View style={styles.nextStepCard}>
              <View style={styles.stepIcon}>
                <Ionicons name="arrow-forward" size={20} color={colors.primary} />
              </View>
              <View style={styles.nextStepBody}>
                <Text style={styles.nextStepEyebrow}>YOUR NEXT STEP</Text>
                <Text style={styles.nextStepTitle}>{WORKER_NEXT_STEP[activeJob.status]}</Text>
                <Text style={styles.nextStepDetail}>Tap the current job below to continue.</Text>
              </View>
            </View>
            <ActiveJobCard
              job={activeJob}
              onPress={() => openActiveJob(activeJob)}
              onPressNavigate={() => {
                if (activeJob.status === 'travelling') {
                  const bookingId = resolveBookingUuid(activeJob.bookingId, activeJob.id);
                  navigation.navigate('NavigationTracking', { job: { ...activeJob, bookingId } });
                } else if (activeJob.location?.latitude && activeJob.location?.longitude) {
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
          )) : (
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
                locality={slot.locality || slot.customerAddress || 'Address to confirm'}
                durationMins={slot.durationMins || 60}
                status={slot.status || 'CONFIRMED'}
                payoutAmount={slot.payoutAmount ?? slot.totalAmount ?? slot.price}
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
    paddingBottom: spacing.xxxl + 32,
  },
  pageHeading: {
    fontSize: 22,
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
    marginBottom: spacing.xl,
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
    fontSize: 11,
    letterSpacing: 0.6,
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
});

export default HomeDashboardScreen;
