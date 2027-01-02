import React, { useState, useEffect, useRef } from 'react';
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
  Animated,
  Linking,
} from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { RootStackParamList } from '../../navigation/types';
import { Job, JobStatus } from '../../types';
import { colors } from '../../theme/colors';
import { borderRadius, shadows, spacing } from '../../theme/spacing';
import { typography } from '../../theme/typography';
import { CustomHeader } from '../../components/CustomHeader';
import { PremiumCard } from '../../components/PremiumCard';
import { PrimaryButton } from '../../components/PrimaryButton';
import { SecondaryButton } from '../../components/SecondaryButton';
import { EmptyState } from '../../components/EmptyState';
import { LocationCard } from '../../components/LocationCard';
import { useApp } from '../../state/AppContext';
import { openTurnByTurnNavigation } from '../../utils/navigationHelper';
import { resolveBookingUuid } from '../../utils/uuid';
import { storageService } from '../../services/storageService';
import { workerApiService } from '../../api/workerApiService';
import {
  computeExpectedCompletionAt,
  formatIstTime,
  formatReadableDuration,
} from '../../utils/schedule';

type Props = NativeStackScreenProps<RootStackParamList, 'ActiveJob'>;

const STATUS_STEPS: { key: JobStatus; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { key: 'accepted', label: 'Accepted', icon: 'checkmark-circle-outline' },
  { key: 'travelling', label: 'Travelling', icon: 'bicycle-outline' },
  { key: 'arrived', label: 'Arrived', icon: 'location-outline' },
  { key: 'started', label: 'In Progress', icon: 'timer-outline' },
  { key: 'completed', label: 'Completed', icon: 'shield-checkmark-outline' },
];

const SCHEDULED_STATUS_STEPS: { key: JobStatus; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { key: 'accepted', label: 'Scheduled', icon: 'calendar-outline' },
  { key: 'arrived', label: 'Arrived', icon: 'location-outline' },
  { key: 'started', label: 'In Progress', icon: 'timer-outline' },
  { key: 'completed', label: 'Completed', icon: 'shield-checkmark-outline' },
];

const NEXT_STEP: Record<JobStatus, { title: string; description: string }> = {
  requested: { title: 'Review your booking', description: 'Check the job details before continuing.' },
  accepted: { title: 'Start travelling', description: 'Tap the button below when you are ready to travel to the customer.' },
  travelling: { title: 'Travel to the customer', description: 'Use navigation to reach the address. Tap Arrived only when you reach the customer.' },
  arrived: { title: 'Verify the customer PIN', description: 'Ask the customer for the 4-digit PIN shown on their app. Verification starts the service.' },
  started: { title: 'Complete the service', description: 'Finish the work, then submit the required completion details and proofs.' },
  completed: { title: 'Service completed', description: 'You have finished this booking.' },
  cancelled: { title: 'Booking cancelled', description: 'This booking is no longer active.' },
};

export const ActiveJobScreen: React.FC<Props> = ({ navigation, route }) => {
  const initialJob = route.params?.job;
  const {
    activeJob,
    updateJobStatus,
    services,
    verifyJobPin,
    addSubServiceToJob,
    requestBookingExtension,
    refreshActiveBookingExtensions,
    rejectJob,
    setActiveJobDirectly,
  } = useApp();

  const routeBookingId = (route.params as any)?.bookingId;
  const activeMatchesRoute =
    !routeBookingId ||
    activeJob?.bookingId === routeBookingId ||
    activeJob?.id === routeBookingId;
  const currentJob: Job | null = (activeMatchesRoute ? activeJob : null) || initialJob || activeJob || null;

  useEffect(() => {
    if (initialJob && (!activeJob || !activeMatchesRoute)) {
      setActiveJobDirectly(initialJob);
    }
  }, [activeJob, activeMatchesRoute, initialJob, setActiveJobDirectly]);

  const resolvedBookingId = resolveBookingUuid(
    (route.params as any)?.bookingId,
    (route.params as any)?.booking?.bookingId,
    (route.params as any)?.booking?.id,
    currentJob?.bookingId,
    currentJob?.id
  );

  const [isStartingTravel, setIsStartingTravel] = useState(false);
  const [isArriving, setIsArriving] = useState(false);
  const [showMoreDetails, setShowMoreDetails] = useState(false);
  const [isPinVerifying, setIsPinVerifying] = useState(false);

  const basePrice = currentJob?.price || 0;
  const extraAddOnsTotal = (currentJob?.subServices || []).reduce(
    (acc, sub) => acc + sub.quantity * sub.price,
    0
  );
  const totalBillAmount =
    currentJob?.totalAmount && currentJob.totalAmount > basePrice
      ? currentJob.totalAmount
      : basePrice + extraAddOnsTotal;

  const handleStartTravelling = async () => {
    if (isStartingTravel) return;
    setIsStartingTravel(true);
    try {
      await updateJobStatus('travelling');
    } catch (e: any) {
      console.warn('[ActiveJobScreen] startTravelling:', e?.message);
      Alert.alert('Could not start travelling', e?.message || 'Please check your connection and try again.');
    } finally {
      setIsStartingTravel(false);
    }
  };

  const handleMarkArrived = async () => {
    if (isArriving) return;
    setIsArriving(true);
    // AppContext confirms the arrival with the server first (it checks GPS proximity) and only then stops tracking.
    try {
      await updateJobStatus('arrived');
    } catch (e: any) {
      Alert.alert('Not marked as arrived', e?.message || 'Please try again when you reach the customer.');
    } finally {
      setIsArriving(false);
    }
  };

  // Live Stopwatch timer
  const [secondsElapsed, setSecondsElapsed] = useState<number>(0);
  const [clockMs, setClockMs] = useState<number | null>(null);

  // 4-Digit Doorstep Security PIN Verification
  const [isPinModalOpen, setIsPinModalOpen] = useState<boolean>(false);
  const [pinDigits, setPinDigits] = useState<string[]>(['', '', '', '']);
  const [pinError, setPinError] = useState<string>('');
  const pinRefs = useRef<React.ElementRef<typeof TextInput>[]>([]);
  const pinShakeAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (pinError && pinError.toLowerCase().includes('pin')) {
      Animated.sequence([
        Animated.timing(pinShakeAnim, { toValue: 10, duration: 60, useNativeDriver: true }),
        Animated.timing(pinShakeAnim, { toValue: -10, duration: 60, useNativeDriver: true }),
        Animated.timing(pinShakeAnim, { toValue: 8, duration: 50, useNativeDriver: true }),
        Animated.timing(pinShakeAnim, { toValue: -8, duration: 50, useNativeDriver: true }),
        Animated.timing(pinShakeAnim, { toValue: 0, duration: 50, useNativeDriver: true }),
      ]).start();
    }
  }, [pinError]);

  // Extra Sub-Service Upsell Modal
  const [isUpsellModalOpen, setIsUpsellModalOpen] = useState<boolean>(false);
  const [selectedSubServiceId, setSelectedSubServiceId] = useState<string>(
    ''
  );
  const [upsellQuantity, setUpsellQuantity] = useState<number>(1);

  // Additional Service Duration Extension Modal
  const [isExtensionModalOpen, setIsExtensionModalOpen] = useState<boolean>(false);
  const [extensionMinutes, setExtensionMinutes] = useState<number>(30);
  const [extensionReason, setExtensionReason] = useState<string>('');
  const [isRequestingExtension, setIsRequestingExtension] = useState<boolean>(false);
  const [extensionError, setExtensionError] = useState<string>('');

  const handleRequestExtension = async () => {
    if (!currentJob || isRequestingExtension) return;
    const bId = resolveBookingUuid(currentJob.bookingId, currentJob.id, resolvedBookingId);
    setExtensionError('');
    setIsRequestingExtension(true);
    try {
      const res = await requestBookingExtension(bId, extensionMinutes, extensionReason);
      if (res.success) {
        setIsExtensionModalOpen(false);
        setExtensionReason('');
        Alert.alert(
          'Request Sent to Customer',
          `Asked customer to approve +${formatReadableDuration(extensionMinutes)}. You will be notified once they respond.`
        );
      } else {
        setExtensionError(res.message);
      }
    } finally {
      setIsRequestingExtension(false);
    }
  };

  // Service checklist items
  const [checklist, setChecklist] = useState<{ id: number; title: string; done: boolean }[]>([]);
  const tasksKey = JSON.stringify(currentJob?.includedTasks || []);
  useEffect(() => {
    const tasks: string[] = JSON.parse(tasksKey);
    setChecklist(tasks.filter(t => typeof t === 'string' && t.trim()).map((title, id) => ({ id, title, done: false })));
  }, [resolvedBookingId, tasksKey]);

  const confirmedMinutes = Number(currentJob?.confirmedDurationMinutes ?? currentJob?.durationMinutes ?? 0) + Number(currentJob?.extendedDurationMinutes ?? 0);
  const startedAt = currentJob?.startedAt || currentJob?.timeline?.startedAt;
  const startMs = startedAt && /^\d{4}-\d{2}-\d{2}T/.test(startedAt) ? Date.parse(/[zZ]|[+-]\d{2}:?\d{2}$/.test(startedAt) ? startedAt : startedAt + '+05:30') : NaN;
  const remainingSeconds = clockMs !== null && Number.isFinite(startMs) && confirmedMinutes > 0
    ? Math.max(0, Math.min(confirmedMinutes * 60, Math.ceil((startMs + confirmedMinutes * 60000 - clockMs) / 1000))) : null;
  const progress = remainingSeconds === null ? 0 : remainingSeconds / (confirmedMinutes * 60);


  useEffect(() => {
    let interval: any;
    setSecondsElapsed(0);
    if (currentJob?.status === 'started') {
      setClockMs(Date.now());
      interval = setInterval(() => {
        setClockMs(Date.now());
        setSecondsElapsed((prev) => prev + 1);
      }, 1000);
    }
    return () => clearInterval(interval);
  }, [currentJob?.status, resolvedBookingId]);

  const formatTimer = (totalSeconds: number) => {
    const hrs = Math.floor(totalSeconds / 3600);
    const mins = Math.floor((totalSeconds % 3600) / 60);
    const secs = totalSeconds % 60;
    return `${hrs > 0 ? `${hrs.toString().padStart(2, '0')}:` : ''}${mins
      .toString()
      .padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const toggleChecklistItem = (id: number) => {
    setChecklist((prev) =>
      prev.map((item) => (item.id === id ? { ...item, done: !item.done } : item))
    );
  };

  const handleStartJob = () => {
    setPinError('');
    setPinDigits(['', '', '', '']);
    setIsPinModalOpen(true);
    // Auto-focus first digit after modal opens
    setTimeout(() => { pinRefs.current[0]?.focus(); }, 300);
  };

  const handleVerifyPinSubmit = async () => {
    if (isPinVerifying) return;
    const fullPin = pinDigits.join('').trim();
    if (!/^\d{4}$/.test(fullPin)) {
      setPinError('Enter the 4-digit PIN from the customer.');
      return;
    }
    setPinError('');
    setIsPinVerifying(true);
    try {
      const activeBookingId = resolveBookingUuid(
        (route.params as any)?.bookingId,
        (route.params as any)?.booking?.bookingId,
        (route.params as any)?.booking?.id,
        currentJob?.bookingId,
        currentJob?.id
      );
      const res = await verifyJobPin(activeBookingId, fullPin);
      if (res.success) {
        setIsPinModalOpen(false);
        setPinDigits(['', '', '', '']);
        Alert.alert('Service started', res.message || 'PIN verified. You can begin the service.');
      } else {
        setPinError(res.message || 'Incorrect PIN. Ask the customer to confirm the code.');
        if (res.errorCode !== 'INVALID_PIN') Alert.alert('Unable to verify PIN', res.message);
      }
    } catch (error: any) {
      setPinError(error?.message || 'Unable to verify PIN. Check your connection.');
    } finally {
      setIsPinVerifying(false);
    }
  };

  const handleConfirmUpsell = async () => {
    if (!selectedSubServiceId) {
      Alert.alert('Choose a service', 'Select an extra service before adding it.');
      return;
    }
    const bookingId = resolveBookingUuid(currentJob?.bookingId, currentJob?.id);
    const res = await addSubServiceToJob(bookingId, selectedSubServiceId, upsellQuantity);
    if (res.success) {
      setIsUpsellModalOpen(false);
      setUpsellQuantity(1);
      Alert.alert('Extra Service Added', res.message);
    }
  };

  const handleCompleteJob = () => {
    if (currentJob) {
      navigation.navigate('JobCompletion', { job: currentJob });
    }
  };

  const handleCancelOrReleaseJob = () => {
    Alert.alert(
      'Release / Cancel Active Job',
      'Are you sure you want to release or cancel this job? It will be removed from your active jobs so you can receive new instant requests.',
      [
        { text: 'Keep Job', style: 'cancel' },
        {
          text: 'Release Job',
          style: 'destructive',
          onPress: async () => {
            const bookingId = resolveBookingUuid(currentJob?.bookingId, currentJob?.id);
            try {
              await rejectJob(bookingId, 'Partner released job');
            } catch {}
            setActiveJobDirectly(null);
            storageService.clearActiveJob();
            navigation.navigate('MainTabs', { screen: 'HomeTab' });
          },
        },
      ]
    );
  };

  const isScheduledCurrentJob =
    currentJob?.bookingType === 'SCHEDULED' ||
    String(currentJob?.bookingType || '').trim().toUpperCase() === 'SCHEDULED' ||
    (!currentJob?.bookingType && Boolean(currentJob?.scheduledAt));
  const activeStatusSteps = isScheduledCurrentJob ? SCHEDULED_STATUS_STEPS : STATUS_STEPS;

  const getStepIndex = (status: JobStatus) => {
    return activeStatusSteps.findIndex((s) => s.key === status);
  };

  const currentStepIdx = currentJob ? getStepIndex(currentJob.status) : 0;

  if (!currentJob) {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <CustomHeader
          title="Active Job"
          showBack
          onBack={() => navigation.navigate('MainTabs', { screen: 'HomeTab' })}
        />
        <EmptyState
          icon="briefcase-outline"
          title="No Active Job in Progress"
          description="Accept an incoming service request from your dashboard to view active details and live navigation here."
          actionLabel="Go to Dashboard"
          onAction={() => navigation.navigate('MainTabs', { screen: 'HomeTab' })}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <CustomHeader
        rightAction={currentJob.status === 'started' ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Emergency assistance" style={styles.safetyAction} onPress={() => Alert.alert('Emergency call', 'Call emergency services on 112?', [{ text: 'Cancel', style: 'cancel' }, { text: 'Call 112', onPress: () => Linking.openURL('tel:112').catch(() => Alert.alert('Call unavailable')) }])}><Ionicons name="warning-outline" size={18} color={colors.danger} /><Text style={styles.safetyLabel}>SOS</Text></TouchableOpacity> : undefined}
        title={currentJob.status === 'started' ? 'Job in progress' : 'Current booking'}
        subtitle={`${currentJob.jobId} · ${currentJob.serviceName}`}
        showBack
        onBack={() => navigation.navigate('MainTabs', { screen: 'HomeTab' })}
      />

      <ScrollView contentContainerStyle={styles.focusScroll} showsVerticalScrollIndicator={false}>
        {/* Each server-confirmed booking stage has one clear next action. */}
        {currentJob.status === 'started' ? (
          <PremiumCard style={styles.progressHero}>
            <Text style={styles.progressService}>{currentJob.serviceName}</Text>
            <View style={styles.timerRing}>
              <Svg width={190} height={190} viewBox="0 0 190 190">
                <Circle cx={95} cy={95} r={82} stroke={colors.border} strokeWidth={12} fill="none" />
                {remainingSeconds !== null ? <Circle cx={95} cy={95} r={82} stroke={colors.successAccent}
                  strokeWidth={12} fill="none" strokeLinecap="round" strokeDasharray={[2 * Math.PI * 82, 2 * Math.PI * 82]}
                  strokeDashoffset={2 * Math.PI * 82 * (1 - progress)} rotation={-90} originX={95} originY={95} /> : null}
              </Svg>
              <View style={styles.timerRingLabel}>
                <Text style={styles.timerUnit}>{remainingSeconds === null ? 'Elapsed on screen' : 'Time remaining'}</Text>
                <Text style={styles.ringDigits}>{formatTimer(remainingSeconds ?? secondsElapsed)}</Text>
                <Text style={styles.timerUnit}>{remainingSeconds === null ? 'Start time unavailable' : 'of ' + formatReadableDuration(confirmedMinutes)}</Text>
              </View>
            </View>
            <Text style={styles.progressService}>Service in progress</Text>
          </PremiumCard>
        ) : <View style={styles.stageHero}>
          <View style={styles.stageMeta}>
            <Text style={styles.stageCounter}>
              {currentStepIdx < 0 ? 'Booking details' : `STEP ${currentStepIdx + 1} OF ${activeStatusSteps.length}`}
            </Text>
            <View style={styles.stageStatusChip}>
              <Ionicons
                name={activeStatusSteps[Math.max(0, currentStepIdx)]?.icon || 'information-circle-outline'}
                size={15}
                color={colors.primary}
              />
              <Text style={styles.stageStatusText}>
                {activeStatusSteps[Math.max(0, currentStepIdx)]?.label || currentJob.status}
              </Text>
            </View>
          </View>
          <Text style={styles.stageTitle}>
            {isScheduledCurrentJob && currentJob.status === 'accepted'
              ? 'Arrive at customer location'
              : NEXT_STEP[currentJob.status].title}
          </Text>
          <Text style={styles.stageDescription}>
            {isScheduledCurrentJob && currentJob.status === 'accepted'
              ? 'Open directions in Maps if needed, then tap I Have Arrived when you reach the customer.'
              : NEXT_STEP[currentJob.status].description}
          </Text>
          {currentJob.status === 'travelling' && currentJob.bookingType !== 'SCHEDULED' && !isScheduledCurrentJob ? (
            <TouchableOpacity
              style={styles.mapLink}
              onPress={() => navigation.navigate('NavigationTracking', { job: currentJob })}
              accessibilityRole="button"
              accessibilityLabel="Open live navigation map"
            >
              <Ionicons name="map-outline" size={19} color={colors.primary} />
              <Text style={styles.mapLinkText}>Open live navigation</Text>
              <Ionicons name="chevron-forward" size={17} color={colors.primary} />
            </TouchableOpacity>
          ) : null}
        </View>}

        {currentJob.status === 'started' && checklist.length > 0 ? (
              <PremiumCard style={styles.detailsCard}>
                <View style={styles.checklistHeaderRow}>
                  <Text style={styles.detailsTitle}>Task checklist</Text>
                  <Text style={styles.checklistCount}>{checklist.filter((item) => item.done).length}/{checklist.length}</Text>
                </View>
                <Text style={styles.checklistExplanation}>Mark tasks as you work. This checklist is local to this screen.</Text>
                {checklist.map((item) => (
                  <TouchableOpacity
                    key={item.id}
                    style={styles.checklistItem}
                    onPress={() => toggleChecklistItem(item.id)}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: item.done }}
                  >
                    <Ionicons name={item.done ? 'checkmark-circle' : 'ellipse-outline'} size={22} color={item.done ? colors.success : colors.textSecondary} />
                    <Text style={styles.checklistLineText}>{item.title}</Text>
                  </TouchableOpacity>
                ))}
              </PremiumCard>
            ) : null}

        {/* Keep only the customer and destination information needed on a visit. */}
        <View style={styles.customerCard}>
          <View style={styles.customerIdentity}>
            {currentJob.customer.avatar ? (
              <Image source={{ uri: currentJob.customer.avatar }} style={styles.avatar} />
            ) : (
              <View style={styles.avatarInitials}>
                <Ionicons name="person-outline" size={22} color={colors.primary} />
              </View>
            )}
            <View style={styles.customerInfo}>
              <Text style={styles.customerLabel}>CUSTOMER</Text>
              <Text style={styles.customerName}>{currentJob.customer.name || 'Customer'}</Text>
              <Text style={styles.orderMetaText}>Booking {currentJob.jobId} · {currentJob.bookingType || 'Service'}</Text>
            </View>
          </View>
        </View>

        {/* Always-visible Schedule, Duration, Expected Completion & Worker Payout Card */}
        <View style={styles.scheduleSummaryCard}>
          <View style={styles.scheduleSummaryRow}>
            <View style={styles.scheduleMetricBox}>
              <Text style={styles.scheduleMetricLabel}>CONFIRMED DURATION</Text>
              <Text style={styles.scheduleMetricValue}>
                {formatReadableDuration(
                  (currentJob.confirmedDurationMinutes || currentJob.durationMinutes || 60) +
                    (currentJob.extendedDurationMinutes || 0)
                )}
              </Text>
              {currentJob.extendedDurationMinutes && currentJob.extendedDurationMinutes > 0 ? (
                <Text style={styles.scheduleExtendedTag}>
                  Includes +{formatReadableDuration(currentJob.extendedDurationMinutes)}
                </Text>
              ) : null}
            </View>
            <View style={styles.scheduleMetricBox}>
              <Text style={styles.scheduleMetricLabel}>WORKER PAYOUT</Text>
              <Text style={[styles.scheduleMetricValue, { color: colors.success }]}>
                ₹{currentJob.netPayout ?? totalBillAmount}
              </Text>
            </View>
          </View>
          <View style={styles.scheduleTimeDivider} />
          <View style={styles.scheduleSummaryRow}>
            <View style={styles.scheduleMetricBox}>
              <Text style={styles.scheduleMetricLabel}>SCHEDULED START</Text>
              <Text style={styles.scheduleMetricSub}>
                {currentJob.scheduledAt ? formatIstTime(currentJob.scheduledAt) : currentJob.scheduledTime || 'Immediate'}
              </Text>
            </View>
            <View style={styles.scheduleMetricBox}>
              <Text style={styles.scheduleMetricLabel}>EXPECTED COMPLETION</Text>
              <Text style={styles.scheduleMetricSub}>
                {formatIstTime(
                  computeExpectedCompletionAt(
                    currentJob.scheduledAt,
                    (currentJob.confirmedDurationMinutes || currentJob.durationMinutes || 60) +
                      (currentJob.extendedDurationMinutes || 0),
                    currentJob.expectedCompletionAt || currentJob.scheduledEndAt
                  )
                ) || 'Calculated on start'}
              </Text>
            </View>
          </View>

          {currentJob.status === 'started' && currentJob.allowAdditionalTime !== false ? (
            currentJob.pendingExtension?.status === 'PENDING' ? (
              <View style={styles.pendingExtensionBanner}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.pendingExtensionTitle}>
                    Waiting for Customer Approval (+{formatReadableDuration(currentJob.pendingExtension.additionalMinutes)})
                  </Text>
                  <Text style={styles.pendingExtensionSub}>
                    Customer must approve before timer & payout extend.
                  </Text>
                </View>
                <TouchableOpacity
                  style={styles.refreshExtBtn}
                  onPress={() => {
                    const bId = resolveBookingUuid(currentJob.bookingId, currentJob.id, resolvedBookingId);
                    void refreshActiveBookingExtensions(bId);
                  }}
                >
                  <Ionicons name="refresh" size={16} color={colors.primary} />
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity
                style={styles.requestExtensionBtn}
                onPress={() => {
                  setExtensionError('');
                  setIsExtensionModalOpen(true);
                }}
                accessibilityRole="button"
              >
                <Ionicons name="add-circle-outline" size={18} color={colors.primary} />
                <Text style={styles.requestExtensionBtnText}>Request Additional Time</Text>
              </TouchableOpacity>
            )
          ) : null}
        </View>
        <LocationCard
          address={currentJob.location.address}
          pincode={currentJob.location.pincode}
          distanceKm={isScheduledCurrentJob ? undefined : currentJob.location.distanceKm}
          etaMinutes={isScheduledCurrentJob ? undefined : currentJob.estimatedArrivalMinutes}
          customerPhone={currentJob.customer.phone}
          onNavigate={() => openTurnByTurnNavigation({
            latitude: currentJob.location.latitude,
            longitude: currentJob.location.longitude,
            label: `${currentJob.customer.name} - ${currentJob.serviceName}`,
            address: currentJob.location.address,
          })}
          onCall={currentJob.customer.phone
            ? () => Linking.openURL(`tel:${currentJob.customer.phone}`)
                .catch(() => Alert.alert('Unable to call', 'Please try again.'))
            : undefined}
          style={styles.destinationCard}
        />

        {/* Extra information is intentionally below the booking action. */}
        <TouchableOpacity
          style={styles.detailsToggle}
          onPress={() => setShowMoreDetails((prev) => !prev)}
          accessibilityRole="button"
          accessibilityState={{ expanded: showMoreDetails }}
          accessibilityLabel={showMoreDetails ? 'Hide booking details' : 'Show booking details'}
        >
          <View style={styles.detailsToggleLeft}>
            <Ionicons name="document-text-outline" size={20} color={colors.primary} />
            <Text style={styles.detailsToggleText}>Booking details and checklist</Text>
          </View>
          <Ionicons name={showMoreDetails ? 'chevron-up' : 'chevron-down'} size={20} color={colors.textSecondary} />
        </TouchableOpacity>

        {showMoreDetails ? (
          <View style={styles.secondaryDetails}>
            <PremiumCard style={styles.detailsCard}>
              <Text style={styles.detailsTitle}>Service and billing information</Text>
              <View style={styles.detailLine}>
                <Text style={styles.detailLabel}>Service</Text>
                <Text style={styles.detailValue}>{currentJob.serviceName}</Text>
              </View>
              <View style={styles.detailLine}>
                <Text style={styles.detailLabel}>Required duration</Text>
                <Text style={styles.detailValue}>{currentJob.estimatedDuration || '60 mins'}</Text>
              </View>
              <View style={styles.detailLine}>
                <Text style={styles.detailLabel}>Your partner payout</Text>
                <Text style={[styles.detailValue, { color: colors.success }]}>₹{currentJob.netPayout ?? totalBillAmount}</Text>
              </View>
              <View style={styles.detailLine}>
                <Text style={styles.detailLabel}>Total shown on booking</Text>
                <Text style={styles.detailValue}>₹{totalBillAmount}</Text>
              </View>
              {currentJob.equipmentRequirements ? (
                <View style={styles.detailLine}>
                  <Text style={styles.detailLabel}>Equipment</Text>
                  <Text style={styles.detailValue}>{currentJob.equipmentRequirements}</Text>
                </View>
              ) : null}
              {currentJob.requireCompletionPhoto ? (
                <View style={styles.detailLine}>
                  <Text style={styles.detailLabel}>Completion photo</Text>
                  <Text style={styles.detailValue}>Required before closing job</Text>
                </View>
              ) : null}
              {Array.isArray(currentJob.includedTasks) && currentJob.includedTasks.length > 0 ? (
                <View style={{ marginTop: 8 }}>
                  <Text style={styles.detailLabel}>Included Tasks:</Text>
                  {currentJob.includedTasks.map((t, i) => (
                    <Text key={i} style={styles.checklistExplanation}>• {t}</Text>
                  ))}
                </View>
              ) : null}
              <View style={styles.detailLine}>
                <Text style={styles.detailLabel}>Payment method</Text>
                <Text style={styles.detailValue}>{currentJob.paymentMode || 'Not provided'}</Text>
              </View>
              <Text style={styles.paymentNotice}>
                Payment is verified separately. Completing a service does not confirm a payment.
              </Text>
            </PremiumCard>



            {currentJob.subServices && currentJob.subServices.length > 0 ? (
              <PremiumCard style={styles.detailsCard}>
                <Text style={styles.detailsTitle}>Extra services on this booking</Text>
                {currentJob.subServices.map((sub, index) => (
                  <View key={sub.subServiceId || index} style={styles.detailLine}>
                    <Text style={styles.detailLabel}>{sub.name} × {sub.quantity}</Text>
                    <Text style={styles.detailValue}>₹{sub.price * sub.quantity}</Text>
                  </View>
                ))}
              </PremiumCard>
            ) : null}

            {currentJob.status === 'started' ? (
              <TouchableOpacity
                style={styles.secondaryTextAction}
                onPress={() => setIsUpsellModalOpen(true)}
                accessibilityRole="button"
              >
                <Ionicons name="add-circle-outline" size={19} color={colors.primary} />
                <Text style={styles.secondaryText}>Add extra service</Text>
              </TouchableOpacity>
            ) : null}

            {['accepted', 'travelling', 'arrived'].includes(currentJob.status) ? (
              <TouchableOpacity
                style={styles.releaseAction}
                onPress={handleCancelOrReleaseJob}
                accessibilityRole="button"
              >
                <Ionicons name="close-circle-outline" size={18} color={colors.danger} />
                <Text style={styles.releaseText}>Release booking</Text>
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity
              style={styles.emergencyAction}
              onPress={() => Alert.alert('Emergency call', 'Call emergency services on 112?', [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Call 112', onPress: () => Linking.openURL('tel:112') },
              ])}
              accessibilityRole="button"
            >
              <Ionicons name="warning-outline" size={18} color={colors.danger} />
              <Text style={styles.releaseText}>Emergency assistance (112)</Text>
            </TouchableOpacity>
          </View>
        ) : null}
      </ScrollView>

      {/* One prominent action at a time; navigation is secondary above. */}
      {['accepted', 'travelling', 'arrived', 'started'].includes(currentJob.status) ? (
        <View style={styles.focusFooter}>
          {currentJob.status === 'started' ? <Text style={styles.footerHint}>Submit required proof and payment details</Text> : null}
          {currentJob.status === 'accepted' && currentJob.bookingType !== 'SCHEDULED' && !isScheduledCurrentJob ? (
            <PrimaryButton
              title={isStartingTravel ? 'Starting travel...' : 'Start Travelling'}
              size="lg"
              fullWidth
              loading={isStartingTravel}
              onPress={handleStartTravelling}
              icon={<Ionicons name="navigate-outline" size={20} color="#FFFFFF" />}
            />
          ) : currentJob.status === 'travelling' || (currentJob.status === 'accepted' && (currentJob.bookingType === 'SCHEDULED' || isScheduledCurrentJob)) ? (
            <PrimaryButton
              title={isArriving ? 'Confirming arrival...' : 'I Have Arrived'}
              size="lg"
              fullWidth
              loading={isArriving}
              onPress={handleMarkArrived}
              icon={<Ionicons name="location-outline" size={20} color="#FFFFFF" />}
            />
          ) : currentJob.status === 'arrived' ? (
            <PrimaryButton
              title="Verify PIN & Start Service"
              size="lg"
              fullWidth
              onPress={handleStartJob}
              icon={<Ionicons name="keypad-outline" size={20} color="#FFFFFF" />}
            />
          ) : (
            <PrimaryButton
              title="Review & Complete Service"
              size="lg"
              fullWidth
              onPress={handleCompleteJob}
              icon={<Ionicons name="checkmark-done-outline" size={20} color="#FFFFFF" />}
            />
          )}
        </View>
      ) : null}

      {/* 4-Digit Doorstep Security PIN Modal */}
      <Modal visible={isPinModalOpen} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.pinModalCard}>
            <View style={styles.pinModalIconCircle}>
              <Ionicons name="keypad-outline" size={28} color={colors.primary} />
            </View>

            <Text style={styles.pinModalTitle}>Enter Customer PIN</Text>
            <Text style={styles.pinModalSubtitle}>
              Ask the customer for their 4-digit security code to start the service:
            </Text>

            {/* 4 PIN Digit Boxes */}
            <Animated.View
              style={[styles.pinBoxesRow, { transform: [{ translateX: pinShakeAnim }] }]}
            >
              {pinDigits.map((d, i) => (
                <TextInput
                  key={i}
                  style={[
                    styles.pinDigitBox,
                    Boolean(d) && styles.pinDigitBoxFilled,
                    Boolean(pinError) && styles.pinDigitBoxError,
                  ]}
                  value={d}
                  onChangeText={(val) => {
                    const updated = [...pinDigits];
                    updated[i] = val.slice(-1);
                    setPinDigits(updated);
                    if (pinError) setPinError('');
                    // Auto-advance to next box
                    if (val.length > 0 && i < 3) {
                      pinRefs.current[i + 1]?.focus();
                    }
                  }}
                  keyboardType="number-pad"
                  maxLength={1}
                  textAlign="center"
                  selectTextOnFocus
                  ref={(r) => { if (r) pinRefs.current[i] = r; }}
                  autoFocus={i === 0}
                />
              ))}
            </Animated.View>

            {pinError ? (
              <Text style={styles.pinErrorText}>{pinError}</Text>
            ) : (
              <View style={styles.demoPinNotice}>
                <Ionicons name="shield-checkmark-outline" size={14} color={colors.primary} />
                <Text style={styles.demoPinNoticeText}>
                  Ask the customer for the 4-digit Service Start PIN shown on their HomeEase tracking screen.
                </Text>
              </View>
            )}

            <PrimaryButton
              title={isPinVerifying ? 'Checking PIN...' : 'Verify PIN & Start Service'}
              size="lg"
              fullWidth
              onPress={handleVerifyPinSubmit}
              loading={isPinVerifying}
              style={{ marginTop: spacing.md }}
            />

            <SecondaryButton
              title="Cancel"
              size="md"
              fullWidth
              variant="subtle"
              onPress={() => {
                setIsPinModalOpen(false);
                setPinDigits(['', '', '', '']);
                setPinError('');
              }}
              style={{ marginTop: spacing.xs }}
            />
          </View>
        </View>
      </Modal>

      {/* Extra Sub-Service Upsell Modal */}
      <Modal visible={isUpsellModalOpen} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.upsellModalCard}>
            <View style={styles.upsellModalHeader}>
              <View>
                <Text style={styles.upsellModalTitle}>Add Extra Service</Text>
                <Text style={styles.upsellModalSubtitle}>On-site customer upsell request</Text>
              </View>
              <TouchableOpacity
                onPress={() => setIsUpsellModalOpen(false)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="close" size={22} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <Text style={styles.upsellSubLabel}>Select Service Add-On:</Text>
            <ScrollView style={{ maxHeight: 220 }} showsVerticalScrollIndicator={false}>
              {services
                .flatMap((svc) => {
                  const nested = svc.subServices || [];
                  if (nested.length > 0) {
                    return nested.map((sub) => ({
                      id: sub.id,
                      serviceId: svc.id,
                      subServiceId: sub.id,
                      name: sub.name,
                      description: sub.description,
                      price: sub.price,
                    }));
                  }
                  const fallbackId = svc.defaultSubServiceId || svc.id;
                  return [
                    {
                      id: fallbackId,
                      serviceId: svc.id,
                      subServiceId: fallbackId,
                      name: svc.name,
                      description: svc.description,
                      price: svc.basePrice ?? 0,
                    },
                  ];
                })
                .map((sub) => {
                  const isSelected = selectedSubServiceId === sub.id;
                  return (
                    <TouchableOpacity
                      key={sub.id}
                      onPress={() => setSelectedSubServiceId(sub.id)}
                      style={[
                        styles.subServiceSelectCard,
                        isSelected && styles.subServiceSelectCardActive,
                      ]}
                      activeOpacity={0.7}
                    >
                      <View style={{ flex: 1 }}>
                        <Text
                          style={[
                            styles.subServiceSelectName,
                            isSelected && styles.subServiceSelectNameActive,
                          ]}
                        >
                          {sub.name}
                        </Text>
                        {sub.description ? (
                          <Text style={styles.subServiceSelectDesc}>{sub.description}</Text>
                        ) : null}
                      </View>
                      <Text
                        style={[
                          styles.subServiceSelectPrice,
                          isSelected && styles.subServiceSelectPriceActive,
                        ]}
                      >
                        ₹{sub.price}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
            </ScrollView>

            {/* Quantity Selector */}
            <View style={styles.qtyRow}>
              <Text style={styles.qtyLabel}>Quantity:</Text>
              <View style={styles.qtyControls}>
                <TouchableOpacity
                  style={styles.qtyBtn}
                  onPress={() => setUpsellQuantity((q) => Math.max(1, q - 1))}
                >
                  <Ionicons name="remove" size={16} color={colors.textPrimary} />
                </TouchableOpacity>
                <Text style={styles.qtyValue}>{upsellQuantity}</Text>
                <TouchableOpacity
                  style={styles.qtyBtn}
                  onPress={() => setUpsellQuantity((q) => q + 1)}
                >
                  <Ionicons name="add" size={16} color={colors.textPrimary} />
                </TouchableOpacity>
              </View>
            </View>

            <PrimaryButton
              title="Add Extra Service to Booking"
              size="lg"
              fullWidth
              onPress={handleConfirmUpsell}
              style={{ marginTop: spacing.md }}
            />
          </View>
        </View>
      </Modal>

      {/* Request Additional Service Time Modal */}
      <Modal visible={isExtensionModalOpen} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.extensionModalCard}>
            <View style={styles.extensionModalHeader}>
              <Text style={styles.extensionModalTitle}>Request Additional Time</Text>
              <TouchableOpacity onPress={() => setIsExtensionModalOpen(false)}>
                <Ionicons name="close" size={24} color={colors.textPrimary} />
              </TouchableOpacity>
            </View>
            <Text style={styles.extensionModalSubtitle}>
              Select extra duration needed. Requires customer approval & checks your next bookings for conflicts.
            </Text>

            <View style={styles.extPresetRow}>
              {[15, 30, 45, 60]
                .filter((m) => m <= (currentJob.maxExtensionMinutes || 120))
                .map((mins) => {
                  const selected = extensionMinutes === mins;
                  return (
                    <TouchableOpacity
                      key={mins}
                      style={[styles.extPresetChip, selected && styles.extPresetChipSelected]}
                      onPress={() => {
                        setExtensionMinutes(mins);
                        setExtensionError('');
                      }}
                    >
                      <Text style={[styles.extPresetText, selected && styles.extPresetTextSelected]}>
                        +{formatReadableDuration(mins)}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
            </View>

            <TextInput
              style={styles.extReasonInput}
              placeholder="Reason (e.g. extra deep cleaning requested by customer)"
              placeholderTextColor={colors.textMuted}
              value={extensionReason}
              onChangeText={setExtensionReason}
              maxLength={200}
            />

            {extensionError ? (
              <View style={styles.extConflictAlert}>
                <Ionicons name="warning-outline" size={18} color="#B91C1C" />
                <Text style={styles.extConflictText}>{extensionError}</Text>
              </View>
            ) : null}

            <PrimaryButton
              title={isRequestingExtension ? 'Sending Request...' : 'Send Request to Customer'}
              size="lg"
              fullWidth
              loading={isRequestingExtension}
              onPress={handleRequestExtension}
              style={{ marginTop: spacing.md }}
            />
          </View>
        </View>
      </Modal>

    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safetyAction: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.dangerLight, borderRadius: 10 },
  safetyLabel: { fontSize: 10, fontWeight: '700', color: colors.danger },
  progressHero: { alignItems: 'center', padding: 16, marginBottom: 12 },
  progressService: { fontSize: 14, fontWeight: '600', color: colors.textSecondary, textAlign: 'center' },
  timerRing: { width: 190, height: 190, alignSelf: 'center', marginVertical: 12 },
  timerRingLabel: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  ringDigits: { fontSize: 34, fontWeight: '800', color: colors.textPrimary, fontVariant: ['tabular-nums'], marginVertical: 4 },
  focusScroll: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xxl,
  },
  stageHero: {
    padding: spacing.lg,
    borderRadius: borderRadius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: spacing.md,
  },
  stageMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  stageCounter: {
    fontSize: 11,
    fontWeight: '800',
    color: colors.primary,
    letterSpacing: 0.6,
  },
  stageStatusChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 5,
    paddingHorizontal: 8,
    borderRadius: borderRadius.full,
    backgroundColor: colors.surface,
    gap: 5,
  },
  stageStatusText: { fontSize: 11, fontWeight: '700', color: colors.primary },
  stageTitle: { fontSize: 22, lineHeight: 28, fontWeight: '800', color: colors.textPrimary },
  stageDescription: {
    fontSize: 14, lineHeight: 21, color: colors.textSecondary,
    marginTop: spacing.sm,
  },
  mapLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 48,
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: borderRadius.md,
    backgroundColor: colors.surface,
  },
  mapLinkText: { flex: 1, fontSize: 14, fontWeight: '700', color: colors.primary },
  workTimerRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: spacing.md },
  workTimerText: { fontSize: 12, fontWeight: '600', color: colors.primary },
  customerCard: {
    backgroundColor: colors.surface,
    borderRadius: borderRadius.lg,
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: spacing.md,
    ...shadows.sm,
  },
  customerIdentity: { flexDirection: 'row', alignItems: 'center' },
  avatarInitials: {
    width: 48, height: 48, borderRadius: 24,
    backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center',
  },
  customerInfo: { flex: 1, minWidth: 0, marginLeft: spacing.md },
  customerLabel: { fontSize: 10, fontWeight: '800', color: colors.textSecondary, letterSpacing: 0.8 },
  destinationCard: { marginBottom: spacing.md },
  detailsToggle: {
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.lg,
    minHeight: 56,
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.md,
  },
  detailsToggleLeft: { flexDirection: 'row', alignItems: 'center', flex: 1, gap: spacing.sm },
  detailsToggleText: { fontSize: 14, fontWeight: '700', color: colors.textPrimary, flex: 1 },
  secondaryDetails: { marginBottom: spacing.lg },
  detailsCard: { marginBottom: spacing.md },
  detailsTitle: { fontSize: 15, fontWeight: '700', color: colors.textPrimary, marginBottom: spacing.md },
  detailLine: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
    gap: spacing.sm,
  },
  detailLabel: { fontSize: 13, color: colors.textSecondary, flex: 1 },
  detailValue: { fontSize: 13, fontWeight: '700', color: colors.textPrimary, flexShrink: 1, textAlign: 'right' },
  paymentNotice: { fontSize: 12, lineHeight: 18, color: colors.textSecondary, marginTop: spacing.sm },
  checklistCount: { fontSize: 13, fontWeight: '700', color: colors.primary },
  checklistExplanation: { fontSize: 12, color: colors.textSecondary, marginBottom: spacing.sm },
  checklistLineText: { fontSize: 13, color: colors.textPrimary, flex: 1, marginLeft: spacing.sm },
  secondaryTextAction: {
    minHeight: 48, flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: spacing.md, gap: spacing.sm,
  },
  secondaryText: { fontSize: 14, fontWeight: '700', color: colors.primary },
  releaseAction: { minHeight: 48, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, gap: spacing.sm },
  emergencyAction: { minHeight: 48, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, gap: spacing.sm },
  releaseText: { fontSize: 13, fontWeight: '600', color: colors.danger },
  focusFooter: {
    backgroundColor: colors.surface,
    borderTopWidth: 1, borderTopColor: colors.border,
    paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.md,
  },
  footerHint: { color: colors.textSecondary, fontSize: 10, fontWeight: '700', letterSpacing: 1, marginBottom: 6 },

  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xxl,
  },
  card: {
    marginBottom: spacing.md,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: spacing.md,
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.xs,
  },
  stepItem: {
    alignItems: 'center',
  },
  stepDot: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  stepDotActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  stepDotCurrent: {
    borderWidth: 2,
    borderColor: colors.secondary,
  },
  stepLabel: {
    fontSize: 10,
    fontWeight: '600',
    color: colors.textSecondary,
    textAlign: 'center',
  },
  stepLabelActive: {
    color: colors.primary,
    fontWeight: '700',
  },
  stepLine: {
    flex: 1,
    height: 2,
    backgroundColor: colors.border,
    marginBottom: 16,
    marginHorizontal: 2,
  },
  stepLineActive: {
    backgroundColor: colors.primary,
  },
  timerCard: {
    marginBottom: spacing.md,
    backgroundColor: '#FFFFFF',
    borderColor: colors.border,
  },
  timerHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  timerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primaryLight,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: borderRadius.full,
    gap: 6,
  },
  recordingPulse: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.textSecondary,
  },
  pulseActive: {
    backgroundColor: colors.primary,
  },
  timerPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primary,
    letterSpacing: 0.5,
  },
  estDuration: {
    fontSize: 12,
    color: colors.textSecondary,
    fontWeight: '500',
  },
  timerDisplay: {
    alignItems: 'center',
    paddingVertical: spacing.md,
  },
  timerDigits: {
    fontSize: 40,
    fontWeight: '800',
    color: colors.primary,
    letterSpacing: 1.5,
  },
  timerUnit: {
    fontSize: 12,
    color: colors.textSecondary,
    fontWeight: '500',
    marginTop: 2,
  },
  timelineDetailsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.sm,
  },
  timelineCol: {
    flex: 1,
    alignItems: 'center',
  },
  timelineDivider: {
    width: 1,
    height: 24,
    backgroundColor: colors.border,
  },
  timelineLbl: {
    fontSize: 11,
    color: colors.textSecondary,
  },
  timelineVal: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textPrimary,
    marginTop: 2,
  },
  customerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.primaryLight,
  },
  customerMeta: {
    flex: 1,
    marginLeft: spacing.md,
  },
  customerName: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  customerPhone: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 1,
  },
  orderMetaText: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  addressText: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
    lineHeight: 16,
  },
  actionButtonsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  sosCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#DC2626',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#DC2626',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.35,
    shadowRadius: 4,
    elevation: 4,
  },
  callCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navRowWrapper: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  primaryNavBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
    paddingVertical: 12,
    borderRadius: borderRadius.md,
    gap: 8,
  },
  primaryNavBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  secondaryNavBtn: {
    width: 46,
    height: 46,
    borderRadius: borderRadius.md,
    backgroundColor: colors.primaryLight,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checklistHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.xs,
  },
  completedCountPill: {
    backgroundColor: colors.primaryLight,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: borderRadius.full,
  },
  completedCountText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primary,
  },
  checklistSub: {
    fontSize: 12,
    color: colors.textSecondary,
    marginBottom: spacing.sm,
  },
  checklistItem: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.sm,
  },
  checkboxDone: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  checklistText: {
    fontSize: 13,
    color: colors.textPrimary,
  },
  checklistTextDone: {
    color: colors.textSecondary,
    textDecorationLine: 'line-through',
  },
  badgePill: {
    backgroundColor: colors.primaryLight,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: borderRadius.full,
  },
  badgePillText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primary,
  },
  extraServiceItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
  },
  extraServiceName: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  extraServiceQty: {
    fontSize: 11,
    color: colors.textSecondary,
  },
  extraServiceAmount: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primary,
  },
  upsellActionCard: {
    marginBottom: spacing.md,
    backgroundColor: colors.primaryLight,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  upsellLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  upsellIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  upsellCardTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  upsellCardSub: {
    fontSize: 11,
    color: colors.textSecondary,
    marginTop: 1,
  },
  addUpsellBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primary,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: borderRadius.md,
    gap: 4,
  },
  addUpsellBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  footer: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(23, 36, 58, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.lg,
  },
  pinModalCard: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: borderRadius.xl,
    padding: spacing.xl,
    alignItems: 'center',
    ...shadows.md,
  },
  pinModalIconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  pinModalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  pinModalSubtitle: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    marginTop: 4,
    marginBottom: spacing.lg,
  },
  pinBoxesRow: {
    flexDirection: 'row',
    gap: spacing.md,
    marginBottom: spacing.md,
  },
  pinDigitBox: {
    width: 52,
    height: 56,
    borderRadius: borderRadius.md,
    borderWidth: 1.5,
    borderColor: colors.border,
    fontSize: 24,
    fontWeight: '700',
    color: colors.textPrimary,
    backgroundColor: colors.background,
  },
  pinDigitBoxFilled: {
    borderColor: colors.primary,
    backgroundColor: '#FFFFFF',
  },
  pinDigitBoxError: {
    borderColor: colors.danger,
  },
  pinErrorText: {
    fontSize: 12,
    color: colors.danger,
    marginBottom: spacing.sm,
  },
  demoPinNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.primaryLight,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: borderRadius.full,
    marginBottom: spacing.md,
  },
  demoPinNoticeText: {
    fontSize: 12,
    color: colors.primary,
    fontWeight: '600',
  },
  upsellModalCard: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: borderRadius.xl,
    padding: spacing.lg,
    ...shadows.md,
  },
  upsellModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  upsellModalTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  upsellModalSubtitle: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 1,
  },
  upsellSubLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textPrimary,
    marginBottom: spacing.xs,
  },
  subServiceSelectCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: spacing.sm + 2,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: spacing.xs,
  },
  subServiceSelectCardActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primaryLight,
  },
  subServiceSelectName: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  subServiceSelectNameActive: {
    color: colors.primary,
  },
  subServiceSelectDesc: {
    fontSize: 11,
    color: colors.textSecondary,
    marginTop: 2,
  },
  subServiceSelectPrice: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
    marginLeft: spacing.sm,
  },
  subServiceSelectPriceActive: {
    color: colors.primary,
  },
  qtyRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: spacing.md,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  qtyLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  qtyControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  qtyBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
  },
  qtyValue: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  cancelJobHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: borderRadius.full,
    backgroundColor: colors.dangerLight,
  },
  cancelJobHeaderText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.danger,
  },
  paymentCard: {
    marginBottom: spacing.md,
    borderWidth: 1.5,
    borderColor: '#DCE3E7',
  },
  paymentCardHeader: {
    paddingBottom: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  paymentBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.xs,
  },
  paymentStatusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: borderRadius.full,
  },
  badgePending: {
    backgroundColor: '#FEF3C7',
  },
  badgePaid: {
    backgroundColor: '#DDF5EC',
  },
  paymentStatusBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  textPending: {
    color: '#D97706',
  },
  textPaid: {
    color: '#087758',
  },
  paymentModeText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  amountDisplayRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    marginTop: spacing.xs,
  },
  amountLabel: {
    fontSize: 12,
    color: colors.textSecondary,
    fontWeight: '500',
  },
  amountValue: {
    fontSize: 28,
    fontWeight: '900',
    color: colors.textPrimary,
    letterSpacing: -0.5,
    marginTop: 2,
  },
  qrCodeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.primaryLight,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  qrBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primary,
  },
  breakdownContainer: {
    paddingTop: spacing.sm,
    gap: 6,
  },
  breakdownRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  breakdownLbl: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  breakdownVal: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  breakdownDivider: {
    height: 1,
    backgroundColor: colors.border,
    marginVertical: 4,
  },
  breakdownTotalLbl: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  breakdownTotalVal: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.primary,
  },
  collectConfirmToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: spacing.md,
    padding: spacing.sm + 2,
    backgroundColor: '#F4F7F8',
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  collectConfirmToggleActive: {
    backgroundColor: '#E4F7EF',
    borderColor: '#86EFAC',
  },
  collectConfirmText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
    flex: 1,
  },
  collectConfirmTextActive: {
    color: '#087758',
    fontWeight: '700',
  },
  qrModalCard: {
    width: '90%',
    backgroundColor: '#FFFFFF',
    borderRadius: borderRadius.xl,
    padding: spacing.xl,
    alignItems: 'center',
    ...shadows.md,
  },
  qrModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    width: '100%',
    marginBottom: spacing.md,
  },
  qrModalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  qrModalSubtitle: {
    fontSize: 13,
    color: colors.primary,
    fontWeight: '700',
    marginTop: 2,
  },
  qrImageContainer: {
    width: 220,
    height: 220,
    backgroundColor: '#FFFFFF',
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: spacing.md,
    overflow: 'hidden',
  },
  qrImage: {
    width: 200,
    height: 200,
  },
  qrInstructionText: {
    fontSize: 12,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 17,
    paddingHorizontal: spacing.sm,
  },
  scheduleSummaryCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: borderRadius.lg,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: '#E5EDF9',
    marginBottom: spacing.md,
    ...shadows.sm,
  },
  scheduleSummaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  scheduleMetricBox: {
    flex: 1,
  },
  scheduleMetricLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.textMuted,
    letterSpacing: 0.4,
    marginBottom: 2,
  },
  extensionModalCard: {
    width: '92%',
    backgroundColor: '#FFFFFF',
    borderRadius: borderRadius.xl,
    padding: spacing.lg,
    ...shadows.md,
  },
  extensionModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.xs,
  },
  extensionModalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  extensionModalSubtitle: {
    fontSize: 12.5,
    color: colors.textSecondary,
    lineHeight: 17,
  },
  scheduleMetricValue: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  scheduleMetricSub: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.primary,
  },
  scheduleExtendedTag: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.primary,
    marginTop: 2,
  },
  scheduleTimeDivider: {
    height: 1,
    backgroundColor: '#EFF3F5',
    marginVertical: spacing.sm,
  },
  requestExtensionBtn: {
    marginTop: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: '#BFDBFE',
    backgroundColor: '#EAF0FA',
  },
  requestExtensionBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primary,
  },
  pendingExtensionBanner: {
    marginTop: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.sm,
    borderRadius: borderRadius.md,
    backgroundColor: '#EAF0FA',
    borderWidth: 1,
    borderColor: '#93C5FD',
  },
  pendingExtensionTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#233E86',
  },
  pendingExtensionSub: {
    fontSize: 11,
    color: '#233E86',
    marginTop: 1,
  },
  refreshExtBtn: {
    padding: 6,
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
  },
  extPresetRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: spacing.md,
  },
  extPresetChip: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
  },
  extPresetChipSelected: {
    borderColor: colors.primary,
    backgroundColor: '#EAF0FA',
  },
  extPresetText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  extPresetTextSelected: {
    color: colors.primary,
  },
  extReasonInput: {
    marginTop: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    color: colors.textPrimary,
    backgroundColor: '#F4F7F8',
  },
  extConflictAlert: {
    marginTop: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: borderRadius.md,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  extConflictText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: '#B91C1C',
  },
});

export default ActiveJobScreen;
