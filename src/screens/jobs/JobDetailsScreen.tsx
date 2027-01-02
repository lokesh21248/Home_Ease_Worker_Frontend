import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Image,
  TouchableOpacity,
  Alert,
  Modal,
  TextInput,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { RootStackParamList } from '../../navigation/types';
import { colors } from '../../theme/colors';
import { borderRadius, shadows, spacing } from '../../theme/spacing';
import { typography } from '../../theme/typography';
import { CustomHeader } from '../../components/CustomHeader';
import { PremiumCard } from '../../components/PremiumCard';
import { PrimaryButton } from '../../components/PrimaryButton';
import { SecondaryButton } from '../../components/SecondaryButton';
import { useApp } from '../../state/AppContext';
import { openTurnByTurnNavigation, safeGoBack } from '../../utils/navigationHelper';
import { resolveBookingUuid } from '../../utils/uuid';
import { workerApiService } from '../../api/workerApiService';
import {
  computeExpectedCompletionAt,
  formatIstTime,
  formatReadableDuration,
} from '../../utils/schedule';

type Props = NativeStackScreenProps<RootStackParamList, 'JobDetails'>;

const SCHEDULED_CANCEL_REASONS = [
  'Personal or family emergency',
  'Vehicle breakdown / unable to commute',
  'Health issue',
  'Schedule conflict with another job',
];

export const JobDetailsScreen: React.FC<Props> = ({ navigation, route }) => {
  const { job } = route.params;
  const { acceptJob, rejectJob, fetchAllScheduleSlots } = useApp();
  const [liveBooking, setLiveBooking] = useState<any>(null);
  const [isAccepting, setIsAccepting] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [cancelModalVisible, setCancelModalVisible] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  const backendStatus = String(liveBooking?.status || '').toUpperCase();
  const isScheduled = job.bookingType === 'SCHEDULED';
  const canAcceptScheduled =
    isScheduled && (backendStatus === 'CONFIRMED' || (!backendStatus && job.status === 'requested'));
  const canCancelScheduled =
    isScheduled &&
    backendStatus !== 'IN_PROGRESS' &&
    backendStatus !== 'COMPLETED' &&
    backendStatus !== 'CANCELLED' &&
    job.status !== 'completed' &&
    job.status !== 'cancelled' &&
    job.status !== 'started';

  const handleAcceptScheduled = async () => {
    if (isAccepting) return;
    setIsAccepting(true);
    const bookingId = resolveBookingUuid(job.bookingId, job.id);
    try {
      const resp = await workerApiService.acceptBooking(bookingId);
      setLiveBooking((prev: any) => ({ ...(prev || {}), ...(resp || {}), status: resp?.status || 'ACCEPTED' }));
      await fetchAllScheduleSlots();
      Alert.alert(
        'Scheduled Job Accepted',
        'You have confirmed this scheduled booking. The customer has been notified.'
      );
    } catch (err: any) {
      Alert.alert(
        'Could not accept scheduled job',
        err?.response?.data?.message || err?.message || 'Unable to accept this scheduled booking.'
      );
    } finally {
      setIsAccepting(false);
    }
  };

  const handleConfirmScheduledCancel = async () => {
    const trimmed = cancelReason.trim();
    if (!trimmed) {
      Alert.alert('Reason Required', 'Please select or enter a cancellation reason.');
      return;
    }
    if (isCancelling) return;
    setIsCancelling(true);
    const bookingId = resolveBookingUuid(job.bookingId, job.id);
    try {
      const resp = await workerApiService.cancelBooking(bookingId, trimmed);
      setCancelModalVisible(false);
      setCancelReason('');
      await fetchAllScheduleSlots();
      const reassigned = resp?.status && String(resp.status).toUpperCase() !== 'CANCELLED';
      Alert.alert(
        reassigned ? 'Booking Reassigned' : 'Scheduled Job Cancelled',
        reassigned
          ? 'Your cancellation was recorded and the booking was reassigned to another available partner.'
          : 'This scheduled booking has been cancelled and the customer has been notified.'
      );
      safeGoBack(navigation, 'MainTabs', { screen: 'JobsTab' });
    } catch (err: any) {
      Alert.alert(
        'Cancellation Failed',
        err?.response?.data?.message || err?.message || 'Could not cancel this scheduled booking.'
      );
    } finally {
      setIsCancelling(false);
    }
  };

  useEffect(() => {
    const bookingUuid = resolveBookingUuid(job.bookingId, job.id);
    workerApiService
      .getBookingDetails(bookingUuid)
      .then((res: any) => {
        if (res) {
          setLiveBooking(res);
        }
      })
      .catch(() => {});
  }, [job]);

  const handleAccept = async () => {
    if (isAccepting) return;
    setIsAccepting(true);
    const bookingId = resolveBookingUuid(job.bookingId, job.id);
    try {
      await acceptJob(bookingId);
      navigation.navigate('ActiveJob', {
        job: { ...job, bookingId, status: 'accepted' },
        bookingId,
      });
    } catch (err: any) {
      Alert.alert(
        'Could not accept job',
        err?.response?.data?.message || err?.message || 'This booking is no longer available.'
      );
    } finally {
      setIsAccepting(false);
    }
  };

  const handleReject = () => {
    Alert.alert(
      'Decline Booking',
      `Are you sure you want to decline job #${job.jobId} for ${job.customer.name}?`,
      [
        { text: 'Keep Job', style: 'cancel' },
        {
          text: 'Decline',
          style: 'destructive',
          onPress: () => {
            const bookingId = resolveBookingUuid(job.bookingId, job.id);
            rejectJob(bookingId);
            safeGoBack(navigation, 'MainTabs', { screen: 'JobsTab' });
          },
        },
      ]
    );
  };

  const getStatusColor = (status: string) => {
    switch (status.toLowerCase()) {
      case 'accepted':
      case 'started':
      case 'completed':
        return colors.success;
      case 'cancelled':
        return colors.danger;
      default:
        return colors.primary;
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* Top Header */}
      <CustomHeader
        title={`Booking #${job.jobId}`}
        subtitle={job.category || 'Home Service'}
        showBack
        onBack={() => safeGoBack(navigation, 'MainTabs', { screen: 'JobsTab' })}
        rightAction={
          <View
            style={[
              styles.statusPill,
              { backgroundColor: getStatusColor(job.status) + '15' },
            ]}
          >
            <View
              style={[
                styles.statusDot,
                { backgroundColor: getStatusColor(job.status) },
              ]}
            />
            <Text
              style={[
                styles.statusText,
                { color: getStatusColor(job.status) },
              ]}
            >
              {job.status.toUpperCase()}
            </Text>
          </View>
        }
      />

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Customer Profile Card */}
        <PremiumCard style={styles.card}>
          <View style={styles.customerRow}>
            <Image
              source={{
                uri:
                  job.customer.avatar ||
                  'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=200',
              }}
              style={styles.avatar}
            />
            <View style={styles.customerMeta}>
              <View style={styles.nameBadgeRow}>
                <Text style={styles.customerName}>{job.customer.name}</Text>
                <View style={styles.verifiedTag}>
                  <Ionicons name="checkmark-circle" size={12} color="#FFFFFF" />
                  <Text style={styles.verifiedText}>VERIFIED</Text>
                </View>
              </View>

              <View style={styles.ratingRow}>
                <Ionicons name="star" size={13} color="#F59E0B" />
                <Text style={styles.ratingText}>
                  {job.customer.rating} ({job.customer.totalBookings} past bookings)
                </Text>
              </View>
            </View>

            {/* Quick Call Button */}
            <TouchableOpacity
              style={styles.callCircle}
              activeOpacity={0.8}
              onPress={() => Alert.alert('Dialing Customer', `Calling ${job.customer.phone}...`)}
            >
              <Ionicons name="call-outline" size={20} color={colors.primary} />
            </TouchableOpacity>
          </View>
        </PremiumCard>

        {/* Service Requirements Card */}
        <PremiumCard style={styles.card}>
          <Text style={styles.sectionHeader}>Service Requirements</Text>
          <View style={styles.serviceItem}>
            <View style={styles.serviceIconWrap}>
              <Ionicons name="construct-outline" size={20} color={colors.primary} />
            </View>
            <View style={styles.serviceTextCol}>
              <Text style={styles.serviceTitle}>{job.serviceName}</Text>
              <Text style={styles.serviceEst}>
                Estimated Duration: {job.estimatedDuration}
              </Text>
            </View>
          </View>

          <View style={styles.divider} />

          {/* Schedule Row */}
          <View style={styles.infoRow}>
            <View style={styles.infoCol}>
              <Text style={styles.infoLabel}>Scheduled Date</Text>
              <View style={styles.infoValueRow}>
                <Ionicons name="calendar-outline" size={16} color={colors.primary} />
                <Text style={styles.infoValue}>{job.scheduledDate}</Text>
              </View>
            </View>

            <View style={styles.infoCol}>
              <Text style={styles.infoLabel}>Scheduled Start</Text>
              <View style={styles.infoValueRow}>
                <Ionicons name="time-outline" size={16} color={colors.primary} />
                <Text style={styles.infoValue}>
                  {liveBooking?.scheduledAt || job.scheduledAt
                    ? formatIstTime(liveBooking?.scheduledAt || job.scheduledAt)
                    : job.scheduledTime}
                </Text>
              </View>
            </View>
          </View>

          <View style={[styles.infoRow, { marginTop: spacing.md }]}>
            <View style={styles.infoCol}>
              <Text style={styles.infoLabel}>Confirmed Duration</Text>
              <View style={styles.infoValueRow}>
                <Ionicons name="hourglass-outline" size={16} color={colors.primary} />
                <Text style={styles.infoValue}>
                  {formatReadableDuration(
                    (liveBooking?.confirmedDurationMinutes ??
                      job.confirmedDurationMinutes ??
                      job.durationMinutes ??
                      60) +
                      (liveBooking?.extendedDurationMinutes ?? job.extendedDurationMinutes ?? 0)
                  )}
                </Text>
              </View>
            </View>

            <View style={styles.infoCol}>
              <Text style={styles.infoLabel}>Expected Completion</Text>
              <View style={styles.infoValueRow}>
                <Ionicons name="checkmark-done-outline" size={16} color={colors.primary} />
                <Text style={styles.infoValue}>
                  {formatIstTime(
                    computeExpectedCompletionAt(
                      liveBooking?.scheduledAt || job.scheduledAt,
                      (liveBooking?.confirmedDurationMinutes ??
                        job.confirmedDurationMinutes ??
                        job.durationMinutes ??
                        60) +
                        (liveBooking?.extendedDurationMinutes ?? job.extendedDurationMinutes ?? 0),
                      liveBooking?.expectedCompletionAt ||
                        job.expectedCompletionAt ||
                        liveBooking?.scheduledEndAt ||
                        job.scheduledEndAt
                    )
                  ) || job.scheduledTime}
                </Text>
              </View>
            </View>
          </View>
        </PremiumCard>

        {/* Destination Location Card */}
        <PremiumCard style={styles.card}>
          <View style={styles.locationHeaderRow}>
            <Text style={styles.sectionHeader}>Service Location</Text>
            <View style={styles.distanceBadge}>
              <Ionicons name="navigate-outline" size={12} color={colors.primary} />
              <Text style={styles.distanceText}>{job.location.distanceKm} km away</Text>
            </View>
          </View>

          <View style={styles.addressBox}>
            <Ionicons name="location-outline" size={20} color={colors.primary} style={{ marginTop: 2 }} />
            <View style={styles.addressTextCol}>
              <Text style={styles.addressLine}>{job.location.address}</Text>
              {job.location.landmark ? (
                <Text style={styles.landmarkLine}>Landmark: {job.location.landmark}</Text>
              ) : null}
              <Text style={styles.cityPincode}>
                {job.location.city} - {job.location.pincode}
              </Text>
            </View>
          </View>

          <View style={styles.navRow}>
            <PrimaryButton
              title="1-Tap GPS (Maps)"
              size="md"
              onPress={() =>
                openTurnByTurnNavigation({
                  latitude: job.location.latitude,
                  longitude: job.location.longitude,
                  label: `${job.customer.name} - ${job.serviceName}`,
                  address: job.location.address,
                })
              }
              icon={<Ionicons name="navigate-circle-outline" size={18} color="#FFFFFF" />}
              style={{ flex: 1.2 }}
            />
            {job.bookingType !== 'SCHEDULED' ? (
              <SecondaryButton
                title="In-App View"
                size="md"
                onPress={() => navigation.navigate('NavigationTracking', { job })}
                icon={<Ionicons name="map-outline" size={18} color={colors.primary} />}
                style={{ flex: 1 }}
              />
            ) : null}
          </View>
        </PremiumCard>

        {/* Customer Instructions */}
        {job.instructions ? (
          <PremiumCard style={styles.card}>
            <Text style={styles.sectionHeader}>Customer Notes & Instructions</Text>
            <View style={styles.notesBox}>
              <Ionicons name="chatbubble-ellipses-outline" size={18} color={colors.primary} />
              <Text style={styles.notesText}>{job.instructions}</Text>
            </View>
          </PremiumCard>
        ) : null}

        {/* Pricing Breakdown Card */}
        <PremiumCard style={styles.card}>
          <Text style={styles.sectionHeader}>Fare & Payout Breakdown</Text>
          <View style={styles.priceRow}>
            <Text style={styles.priceItemLabel}>Service Total (Customer Paid)</Text>
            <Text style={styles.priceItemValue}>₹{job.price}</Text>
          </View>
          <View style={styles.priceRow}>
            <Text style={styles.priceItemLabel}>Platform Fee / Commission (15%)</Text>
            <Text style={[styles.priceItemValue, { color: colors.danger }]}>
              - ₹{job.commission}
            </Text>
          </View>
          <View style={styles.priceRow}>
            <Text style={styles.priceItemLabel}>Payment Mode</Text>
            <View style={styles.payModePill}>
              <Ionicons name="card-outline" size={12} color={colors.primary} />
              <Text style={styles.payModeText}>{job.paymentMode}</Text>
            </View>
          </View>

          <View style={styles.payoutHighlightBox}>
            <View>
              <Text style={styles.payoutTitle}>Your Net Take-Home</Text>
              <Text style={styles.payoutSub}>Direct credit to wallet on completion</Text>
            </View>
            <Text style={styles.netPayoutValue}>₹{job.netPayout}</Text>
          </View>
        </PremiumCard>
      </ScrollView>

      {/* Action Footer */}
      <View style={styles.footer}>
        {isScheduled ? (
          <View style={styles.btnRow}>
            {canCancelScheduled ? (
              <SecondaryButton
                title="Cancel Job"
                size="lg"
                disabled={isAccepting || isCancelling}
                onPress={() => setCancelModalVisible(true)}
                style={styles.rejectBtn}
                textStyle={{ color: colors.danger }}
              />
            ) : null}
            {canAcceptScheduled ? (
              <PrimaryButton
                title={isAccepting ? 'Accepting...' : 'Accept Scheduled Job'}
                size="lg"
                loading={isAccepting}
                disabled={isAccepting || isCancelling}
                onPress={handleAcceptScheduled}
                style={styles.acceptBtn}
                icon={<Ionicons name="checkmark-circle-outline" size={18} color="#FFFFFF" />}
              />
            ) : (
              <SecondaryButton
                title="Back to Scheduled Bookings"
                size="lg"
                onPress={() => safeGoBack(navigation, 'MainTabs', { screen: 'JobsTab' })}
                style={styles.acceptBtn}
                icon={<Ionicons name="calendar-outline" size={18} color={colors.primary} />}
              />
            )}
          </View>
        ) : job.status === 'requested' ? (
          <View style={styles.btnRow}>
            <SecondaryButton
              title="Decline"
              size="lg"
              onPress={handleReject}
              style={styles.rejectBtn}
              textStyle={{ color: colors.danger }}
            />
            <PrimaryButton
              title={isAccepting ? 'Accepting...' : 'Accept & Start'}
              size="lg"
              loading={isAccepting}
              onPress={handleAccept}
              style={styles.acceptBtn}
              icon={<Ionicons name="checkmark-circle-outline" size={18} color="#FFFFFF" />}
            />
          </View>
        ) : (
          <PrimaryButton
            title="Proceed to Active Job Screen"
            size="lg"
            fullWidth
            onPress={() => {
              const bookingId = resolveBookingUuid(job.bookingId, job.id);
              navigation.navigate('ActiveJob', { job: { ...job, bookingId }, bookingId });
            }}
            iconRight={<Ionicons name="arrow-forward-outline" size={18} color="#FFFFFF" />}
          />
        )}
      </View>

      {/* Mandatory Cancellation Reason Modal for Scheduled Jobs */}
      <Modal
        visible={cancelModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!isCancelling) setCancelModalVisible(false);
        }}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Cancel Scheduled Job</Text>
            <Text style={styles.modalSubtitle}>
              A cancellation reason is required. If another eligible partner is free, the booking will be reassigned automatically.
            </Text>

            {SCHEDULED_CANCEL_REASONS.map((preset) => {
              const selected = cancelReason === preset;
              return (
                <TouchableOpacity
                  key={preset}
                  style={[styles.reasonChip, selected && styles.reasonChipSelected]}
                  onPress={() => setCancelReason(preset)}
                  activeOpacity={0.75}
                >
                  <Ionicons
                    name={selected ? 'radio-button-on' : 'radio-button-off'}
                    size={18}
                    color={selected ? colors.primary : colors.textMuted}
                  />
                  <Text style={[styles.reasonChipText, selected && styles.reasonChipTextSelected]}>
                    {preset}
                  </Text>
                </TouchableOpacity>
              );
            })}

            <TextInput
              style={styles.reasonInput}
              placeholder="Or enter a specific reason..."
              placeholderTextColor={colors.textMuted}
              value={cancelReason}
              onChangeText={setCancelReason}
              multiline
              maxLength={240}
            />

            <View style={styles.btnRow}>
              <SecondaryButton
                title="Keep Job"
                size="md"
                disabled={isCancelling}
                onPress={() => setCancelModalVisible(false)}
                style={{ flex: 1 }}
              />
              <PrimaryButton
                title={isCancelling ? 'Cancelling...' : 'Confirm Cancel'}
                size="md"
                loading={isCancelling}
                disabled={isCancelling || !cancelReason.trim()}
                onPress={handleConfirmScheduledCancel}
                style={{ flex: 1.3, backgroundColor: colors.danger }}
              />
            </View>
          </View>
        </View>
      </Modal>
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
    paddingTop: spacing.md,
    paddingBottom: spacing.xxl,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 4,
    borderRadius: borderRadius.full,
    gap: 4,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  card: {
    marginBottom: spacing.md,
  },
  customerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  avatar: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: colors.primaryLight,
  },
  customerMeta: {
    flex: 1,
    marginLeft: spacing.md,
  },
  nameBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  customerName: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  verifiedTag: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primary,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    gap: 3,
  },
  verifiedText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  ratingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
    gap: 4,
  },
  ratingText: {
    fontSize: 12,
    color: colors.textSecondary,
    fontWeight: '500',
  },
  callCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionHeader: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: spacing.md,
  },
  serviceItem: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  serviceIconWrap: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  serviceTextCol: {
    flex: 1,
    marginLeft: spacing.md,
  },
  serviceTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  serviceEst: {
    fontSize: 13,
    color: colors.textSecondary,
    marginTop: 2,
  },
  divider: {
    height: 1,
    backgroundColor: colors.border,
    marginVertical: spacing.md,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  infoCol: {
    flex: 1,
  },
  infoLabel: {
    fontSize: 12,
    color: colors.textSecondary,
    fontWeight: '500',
    marginBottom: 4,
  },
  infoValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  infoValue: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  locationHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  distanceBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primaryLight,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: borderRadius.full,
    gap: 4,
  },
  distanceText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primary,
  },
  addressBox: {
    flexDirection: 'row',
    backgroundColor: colors.background,
    padding: spacing.md,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: spacing.md,
  },
  addressTextCol: {
    flex: 1,
    marginLeft: spacing.sm,
  },
  addressLine: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
    lineHeight: 20,
  },
  landmarkLine: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  cityPincode: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  navRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  notesBox: {
    flexDirection: 'row',
    backgroundColor: colors.primaryLight,
    padding: spacing.md,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
    alignItems: 'flex-start',
  },
  notesText: {
    flex: 1,
    fontSize: 13,
    color: colors.textPrimary,
    lineHeight: 18,
  },
  priceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing.xs + 2,
  },
  priceItemLabel: {
    fontSize: 13,
    color: colors.textSecondary,
  },
  priceItemValue: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  payModePill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primaryLight,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: borderRadius.full,
    gap: 4,
  },
  payModeText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primary,
  },
  payoutHighlightBox: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: colors.primary,
    padding: spacing.md,
    borderRadius: borderRadius.md,
    marginTop: spacing.md,
  },
  payoutTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  payoutSub: {
    fontSize: 11,
    color: 'rgba(255, 255, 255, 0.8)',
    marginTop: 2,
  },
  netPayoutValue: {
    fontSize: 22,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  footer: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  btnRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  rejectBtn: {
    flex: 1,
    borderColor: colors.danger,
  },
  acceptBtn: {
    flex: 2,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: borderRadius.xl,
    padding: spacing.lg,
    gap: spacing.sm,
    ...shadows.lg,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  modalSubtitle: {
    fontSize: 13,
    color: colors.textSecondary,
    lineHeight: 18,
    marginBottom: spacing.xs,
  },
  reasonChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 10,
    paddingHorizontal: spacing.md,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  reasonChipSelected: {
    borderColor: colors.primary,
    backgroundColor: '#EFF6FF',
  },
  reasonChipText: {
    fontSize: 13,
    color: colors.textPrimary,
    flex: 1,
  },
  reasonChipTextSelected: {
    fontWeight: '600',
    color: colors.primary,
  },
  reasonInput: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.md,
    padding: spacing.sm + 2,
    minHeight: 68,
    textAlignVertical: 'top',
    fontSize: 13,
    color: colors.textPrimary,
    marginVertical: spacing.xs,
  },
});

export default JobDetailsScreen;
