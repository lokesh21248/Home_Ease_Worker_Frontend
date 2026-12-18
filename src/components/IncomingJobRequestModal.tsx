import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  Animated,
  ScrollView,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import { borderRadius, shadows, spacing } from '../theme/spacing';
import { Job } from '../types';
import { PrimaryButton } from './PrimaryButton';
import { SecondaryButton } from './SecondaryButton';
import { alertFeedbackService } from '../services/alertFeedbackService';

interface IncomingJobRequestModalProps {
  visible: boolean;
  job: Job | null;
  onAccept: (job: Job) => void | Promise<void>;
  onReject: (job: Job) => void | Promise<void>;
  countdownSeconds?: number;
}

export const IncomingJobRequestModal: React.FC<IncomingJobRequestModalProps> = ({
  visible,
  job,
  onAccept,
  onReject,
  countdownSeconds = 20,
}) => {
  const insets = useSafeAreaInsets();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const remainingRef = useRef(countdownSeconds);
  const [timeLeft, setTimeLeft] = useState<number>(countdownSeconds);
  const timerRef = useRef<any>(null);
  const pulseAnim = useRef(new Animated.Value(1)).current;

  const jobKey = job?.bookingId || job?.id;
  const jobRef = useRef(job);
  const rejectRef = useRef(onReject);
  jobRef.current = job;
  rejectRef.current = onReject;

  const respond = async (accept: boolean) => {
    if (!jobRef.current || pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    try {
      await (accept ? onAccept(jobRef.current) : onReject(jobRef.current));
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  };

  // Reset countdown only when a different request opens, not on store refresh.
  useEffect(() => {
    let pulse: Animated.CompositeAnimation | undefined;
    if (visible && jobKey) {
      remainingRef.current = countdownSeconds;
      setTimeLeft(countdownSeconds);
      alertFeedbackService.playJobAlertFeedback();

      // Pulsing alert animation
      pulse = Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, {
            toValue: 1.15,
            duration: 600,
            useNativeDriver: true,
          }),
          Animated.timing(pulseAnim, {
            toValue: 1.0,
            duration: 600,
            useNativeDriver: true,
          }),
        ])
      );
      pulse.start();

      if (timerRef.current) clearInterval(timerRef.current);

      timerRef.current = setInterval(() => {
        if (pendingRef.current) return;
        remainingRef.current = Math.max(0, remainingRef.current - 1);
        setTimeLeft(remainingRef.current);
        if (remainingRef.current === 0) {
          clearInterval(timerRef.current);
          const expiringJob = jobRef.current;
          if (expiringJob && (expiringJob.bookingId || expiringJob.id) === jobKey) {
            void rejectRef.current(expiringJob);
          }
        }
      }, 1000);
    } else {
      if (timerRef.current) clearInterval(timerRef.current);
    }

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      pulse?.stop();
      pulseAnim.setValue(1);
    };
  }, [visible, jobKey, countdownSeconds, pulseAnim]);



  if (!visible || !job) {
    return null;
  }

  const progress = Math.max(0, Math.min(1, timeLeft / countdownSeconds));
  const isUrgent = timeLeft <= 10;
  const payoutAmount = job.netPayout ?? job.price;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      statusBarTranslucent
    >
      <View style={styles.modalOverlay}>
        <View style={styles.sheetContainer}>
          {/* Urgency Progress Bar */}
          <View style={styles.progressBarTrack}>
            <View
              style={[
                styles.progressBarFill,
                {
                  width: `${progress * 100}%`,
                  backgroundColor: isUrgent ? colors.danger : colors.primary,
                },
              ]}
            />
          </View>

          <ScrollView
            bounces={false}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={[styles.sheetContent, { paddingBottom: Math.max(insets.bottom, spacing.xl) }]}
          >
            {/* Header with Countdown Clock */}
            <View style={styles.headerRow}>
              <View style={styles.alertHeaderBadge}>
                <Animated.View
                  style={[
                    styles.pulseDot,
                    {
                      transform: [{ scale: pulseAnim }],
                      backgroundColor: isUrgent ? colors.danger : colors.primary,
                    },
                  ]}
                />
                <Text style={styles.alertTitle}>{job.bookingType === 'INSTANT' ? 'Instant booking' : job.bookingType === 'SCHEDULED' ? 'Scheduled booking' : 'New booking'}</Text>
              </View>

              {/* Countdown Pill */}
              <View
                style={[
                  styles.countdownPill,
                  isUrgent && styles.countdownPillUrgent,
                ]}
              >
                <Ionicons
                  name="time-outline"
                  size={14}
                  color={isUrgent ? colors.danger : colors.primary}
                />
                <Text
                  style={[
                    styles.countdownText,
                    isUrgent && styles.countdownTextUrgent,
                  ]}
                >
                  {timeLeft}s
                </Text>
              </View>
            </View>

            {/* Service Title & Order ID */}
            <View style={styles.titleSection}>
              <Text style={styles.serviceName}>{job.serviceName}</Text>
              <Text style={styles.orderNumber}>
                Booking #{job.jobId}
              </Text>
            </View>

            {/* Payout & Earnings Ribbon */}
            <View style={styles.payoutCard}>
              <View>
                <Text style={styles.payoutLabel}>Estimated Partner Earning</Text>
                <Text style={styles.payoutSubtext}>Estimated from booking details</Text>
              </View>
              <Text style={styles.payoutValue}>{payoutAmount != null ? `₹${payoutAmount}` : 'Not available'}</Text>
            </View>

            {/* Key Distance, ETA & Duration Metrics */}
            <View style={styles.metricsRow}>
              <View style={styles.metricItem}>
                <Ionicons name="location-outline" size={18} color={colors.primary} />
                <Text style={styles.metricValue}>
                  {job.location?.distanceKm != null && job.location.distanceKm > 0 ? `${job.location.distanceKm} km` : '—'}
                </Text>
                <Text style={styles.metricLabel}>Distance</Text>
              </View>

              <View style={styles.metricDivider} />

              <View style={styles.metricItem}>
                <Ionicons name="navigate-outline" size={18} color={colors.primary} />
                <Text style={styles.metricValue}>
                  {job.estimatedArrivalMinutes ? `${job.estimatedArrivalMinutes} mins` : '—'}
                </Text>
                <Text style={styles.metricLabel}>Est. Travel</Text>
              </View>

              <View style={styles.metricDivider} />

              <View style={styles.metricItem}>
                <Ionicons name="hourglass-outline" size={18} color={colors.primary} />
                <Text style={styles.metricValue}>{job.estimatedDuration || '—'}</Text>
                <Text style={styles.metricLabel}>
                  {job.bookingType === 'SCHEDULED' ? job.scheduledTime || 'Time unavailable' : 'Duration'}
                </Text>
              </View>
            </View>

            {/* Sub Services Included */}
            {job.subServices && job.subServices.length > 0 && (
              <View style={styles.subServicesCard}>
                <Text style={styles.sectionTitle}>Tasks to Perform</Text>
                {job.subServices.map((sub, index) => (
                  <View key={index} style={styles.subServiceRow}>
                    <Ionicons name="checkmark-circle-outline" size={16} color={colors.primary} />
                    <Text style={styles.subServiceText}>
                      {typeof sub === 'string' ? sub : sub.name}
                    </Text>
                  </View>
                ))}
              </View>
            )}

            {/* Customer Location & Area */}
            <View style={styles.locationCard}>
              <View style={styles.locationHeaderRow}>
                <View style={styles.customerAvatar}>
                  <Ionicons name="person" size={16} color={colors.primary} />
                </View>
                <View style={{ flex: 1, marginLeft: spacing.sm }}>
                  <Text style={styles.customerName}>
                    {job.customer?.name || 'Customer'}
                  </Text>
                  <Text style={styles.customerArea} numberOfLines={1}>
                    {job.location?.landmark || job.location?.city || 'Area unavailable'}
                  </Text>
                </View>
              </View>

              <View style={styles.addressBox}>
                <Ionicons name="map-outline" size={16} color={colors.textSecondary} />
                <Text style={styles.fullAddressText} numberOfLines={2}>
                  {job.location?.address || 'Address provided upon acceptance'}
                </Text>
              </View>

              {job.instructions ? (
                <View style={styles.instructionsBox}>
                  <Ionicons name="information-circle-outline" size={14} color={colors.warning} />
                  <Text style={styles.instructionsText}>
                    "{job.instructions}"
                  </Text>
                </View>
              ) : null}
            </View>

            {/* Accept / Decline Action Buttons */}
            <View style={styles.actionButtonsCol}>
              <PrimaryButton
                title={`Accept booking (${timeLeft}s)`}
                loading={pending}
                disabled={timeLeft === 0}
                size="lg"
                icon={<Ionicons name="checkmark-circle" size={20} color="#FFFFFF" />}
                onPress={() => void respond(true)}
              />

              <SecondaryButton
                title="Decline Request"
                size="md"
                disabled={pending || timeLeft === 0}
                onPress={() => void respond(false)}
                style={{ marginTop: spacing.sm }}
              />
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 30, 54, 0.75)',
    justifyContent: 'flex-end',
  },
  sheetContainer: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: borderRadius.xl,
    borderTopRightRadius: borderRadius.xl,
    maxHeight: '88%',
    overflow: 'hidden',
    ...shadows.lg,
  },
  progressBarTrack: {
    height: 4,
    backgroundColor: colors.surfaceAlt,
    width: '100%',
  },
  progressBarFill: {
    height: '100%',
  },
  sheetContent: {
    padding: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  alertHeaderBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primarySoft,
    paddingHorizontal: spacing.sm,
    paddingVertical: 5,
    borderRadius: borderRadius.full,
  },
  pulseDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 6,
  },
  alertTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: colors.primary,
    letterSpacing: 0.8,
  },
  countdownPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primarySoft,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: borderRadius.full,
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  countdownPillUrgent: {
    backgroundColor: colors.dangerLight,
    borderColor: colors.danger,
  },
  countdownText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primary,
    marginLeft: 4,
  },
  countdownTextUrgent: {
    color: colors.danger,
  },
  titleSection: {
    marginBottom: spacing.md,
  },
  serviceName: {
    fontSize: 20,
    fontWeight: '800',
    color: colors.textPrimary,
    marginBottom: 4,
  },
  orderNumber: {
    fontSize: 13,
    color: colors.textSecondary,
    fontWeight: '500',
  },
  payoutCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: colors.surfaceAlt,
    padding: spacing.md,
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: spacing.md,
  },
  payoutLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  payoutSubtext: {
    fontSize: 11,
    color: colors.textSecondary,
    marginTop: 2,
  },
  payoutValue: {
    fontSize: 24,
    fontWeight: '900',
    color: colors.primary,
  },
  metricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.sm,
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: spacing.md,
  },
  metricItem: {
    flex: 1,
    alignItems: 'center',
  },
  metricValue: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
    marginTop: 4,
  },
  metricLabel: {
    fontSize: 11,
    color: colors.textSecondary,
    marginTop: 2,
  },
  metricDivider: {
    width: 1,
    height: 28,
    backgroundColor: colors.border,
  },
  subServicesCard: {
    backgroundColor: colors.surface,
    padding: spacing.md,
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: spacing.md,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: spacing.xs,
  },
  subServiceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 6,
  },
  subServiceText: {
    fontSize: 13,
    color: colors.textPrimary,
    marginLeft: spacing.xs,
  },
  locationCard: {
    backgroundColor: colors.surfaceAlt,
    padding: spacing.md,
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: spacing.lg,
  },
  locationHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  customerAvatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  customerName: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  customerArea: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  addressBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: colors.surface,
    padding: spacing.sm,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  fullAddressText: {
    flex: 1,
    fontSize: 12,
    color: colors.textSecondary,
    marginLeft: spacing.xs,
    lineHeight: 17,
  },
  instructionsBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.warningLight,
    padding: spacing.xs,
    borderRadius: borderRadius.sm,
    marginTop: spacing.xs,
  },
  instructionsText: {
    fontSize: 11,
    color: '#92400E',
    marginLeft: 4,
    fontStyle: 'italic',
  },
  actionButtonsCol: {
    width: '100%',
  },
});
