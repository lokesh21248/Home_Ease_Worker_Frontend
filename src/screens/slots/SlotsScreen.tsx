import React, { useState, useEffect, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
  Modal,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useAppNavigation as useNavigation } from '../../navigation/useAppNavigation';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList } from '../../navigation/types';
import { colors } from '../../theme/colors';
import { borderRadius, shadows, spacing } from '../../theme/spacing';
import { useApp } from '../../state/AppContext';
import { WorkerScheduleSlot } from '../../types';
import { CustomHeader } from '../../components/CustomHeader';
import { SlotCalendar } from '../../components/SlotCalendar';
import { PremiumCard } from '../../components/PremiumCard';
import { SectionHeader } from '../../components/SectionHeader';
import { PrimaryButton } from '../../components/PrimaryButton';
import { SecondaryButton } from '../../components/SecondaryButton';
import { EmptyState } from '../../components/EmptyState';
import { SkeletonCardList } from '../../components/LoadingSkeleton';
import { ScheduledBookingCard } from '../../components/ScheduledBookingCard';
import {
  addDaysToKey,
  formatIstTime,
  formatReadableDuration,
  scheduledDateKey,
  summarizeWorkingHours,
  todayIstKey,
} from '../../utils/schedule';

type FilterType = 'all' | 'today' | 'tomorrow' | 'upcoming' | 'completed' | 'cancelled';

type SlotPeriod = 'Morning' | 'Afternoon' | 'Evening';

interface DateSlotOption {
  id: string;
  label: string;
  start: string;
  end: string;
  period: SlotPeriod;
}

const DATE_SLOT_OPTIONS: DateSlotOption[] = [
  { id: '06-08', label: '6 AM – 8 AM', start: '06:00', end: '08:00', period: 'Morning' },
  { id: '08-10', label: '8 AM – 10 AM', start: '08:00', end: '10:00', period: 'Morning' },
  { id: '10-12', label: '10 AM – 12 PM', start: '10:00', end: '12:00', period: 'Morning' },
  { id: '12-14', label: '12 PM – 2 PM', start: '12:00', end: '14:00', period: 'Afternoon' },
  { id: '14-16', label: '2 PM – 4 PM', start: '14:00', end: '16:00', period: 'Afternoon' },
  { id: '16-17', label: '4 PM – 5 PM', start: '16:00', end: '17:00', period: 'Afternoon' },
  { id: '17-19', label: '5 PM – 7 PM', start: '17:00', end: '19:00', period: 'Evening' },
  { id: '19-21', label: '7 PM – 9 PM', start: '19:00', end: '21:00', period: 'Evening' },
  { id: '21-22', label: '9 PM – 10 PM', start: '21:00', end: '22:00', period: 'Evening' },
];

const SLOT_PERIODS: SlotPeriod[] = ['Morning', 'Afternoon', 'Evening'];

function normalizeHhmm(raw?: string): string {
  if (!raw) return '';
  const m = /(\d{1,2}):(\d{2})/.exec(raw.trim());
  if (!m) return '';
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

function isoDayOfWeekFromKey(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const jsDay = dt.getUTCDay();
  return jsDay === 0 ? 7 : jsDay;
}

function isBookingInDateSlot(booking: WorkerScheduleSlot, option: DateSlotOption): boolean {
  if (String(booking.status || '').toUpperCase() === 'CANCELLED') return false;
  let hhmm = '';
  if (booking.scheduledAt && booking.scheduledAt.includes('T')) {
    const ms = Date.parse(booking.scheduledAt);
    if (Number.isFinite(ms)) {
      const ist = new Date(ms + 5.5 * 60 * 60 * 1000);
      hhmm = `${String(ist.getUTCHours()).padStart(2, '0')}:${String(ist.getUTCMinutes()).padStart(2, '0')}`;
    }
  }
  if (!hhmm && booking.timeWindow) {
    const startPart = booking.timeWindow.split(/[\-–]/)[0].trim();
    const m = /(\d{1,2}):(\d{2})\s*(AM|PM)?/i.exec(startPart);
    if (m) {
      let hrs = parseInt(m[1], 10);
      const mod = m[3]?.toUpperCase();
      if (mod === 'PM' && hrs < 12) hrs += 12;
      if (mod === 'AM' && hrs === 12) hrs = 0;
      hhmm = `${String(hrs).padStart(2, '0')}:${m[2]}`;
    }
  }
  return Boolean(hhmm) && hhmm >= option.start && hhmm < option.end;
}

export const SlotsScreen: React.FC = () => {
  const navigation = useNavigation();

  const {
    allScheduleSlots = [],
    fetchAllScheduleSlots,
    fetchAvailabilityData,
    availabilityError,
    slotsError,
    updateSlotStatus,
    weeklySchedule,
    dateAvailability,
    saveDateAvailability,
    timeOffList,
    addWorkerTimeOff,
    deleteWorkerTimeOff,
  } = useApp();

  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<FilterType>('all');
  const [loading, setLoading] = useState(true);
  // Dates are India calendar days (IST), never the phone's own time zone and never a UTC date.
  const [selectedDate, setSelectedDate] = useState<string>(todayIstKey());
  const [selectedSlotIds, setSelectedSlotIds] = useState<string[]>([]);
  const [savingSlots, setSavingSlots] = useState(false);

  // Time-off Modal State
  const [isTimeOffModalOpen, setIsTimeOffModalOpen] = useState(false);
  const [timeOffReason, setTimeOffReason] = useState('Personal Work');

  const loadData = async () => {
    try {
      setLoading(true);
      // Both loaders record their own failure (slotsError / availabilityError); neither is swallowed into "empty".
      await Promise.all([
        typeof fetchAllScheduleSlots === 'function' ? fetchAllScheduleSlots() : Promise.resolve(),
        typeof fetchAvailabilityData === 'function' ? fetchAvailabilityData() : Promise.resolve(),
      ]);
    } catch (err) {
      console.warn('[SlotsScreen] loadData error:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const selectedDow = useMemo(() => isoDayOfWeekFromKey(selectedDate), [selectedDate]);

  useEffect(() => {
    const perDate = dateAvailability?.[selectedDate];
    if (perDate) {
      if (perDate.isExplicitlyCleared || !Array.isArray(perDate.slots) || perDate.slots.length === 0) {
        setSelectedSlotIds([]);
        return;
      }
      const matching = DATE_SLOT_OPTIONS.filter((opt) =>
        perDate.slots.some((s) => {
          const st = normalizeHhmm(s.startTime);
          const en = normalizeHhmm(s.endTime);
          return Boolean(st && en) && opt.start >= st && opt.end <= en;
        })
      ).map((o) => o.id);
      setSelectedSlotIds(matching);
      return;
    }

    const dayEntry = (weeklySchedule || []).find((d) => Number(d.dayOfWeek) === selectedDow);
    if (!dayEntry || !dayEntry.isAvailable) {
      setSelectedSlotIds([]);
      return;
    }
    const start = normalizeHhmm(dayEntry.startTime) || '08:00';
    const end = normalizeHhmm(dayEntry.endTime) || '20:00';
    const brkStart = normalizeHhmm(dayEntry.breakStartTime);
    const brkEnd = normalizeHhmm(dayEntry.breakEndTime);
    const matching = DATE_SLOT_OPTIONS.filter((opt) => {
      if (opt.start < start || opt.end > end) return false;
      if (brkStart && brkEnd && opt.start < brkEnd && opt.end > brkStart) return false;
      return true;
    }).map((o) => o.id);
    setSelectedSlotIds(matching);
  }, [selectedDate, selectedDow, dateAvailability, weeklySchedule]);

  const bookingsOnSelectedDate = useMemo(() => {
    const list = Array.isArray(allScheduleSlots) ? allScheduleSlots : [];
    return list.filter(
      (slot) => Boolean(slot.bookingId) && scheduledDateKey(slot.scheduledAt) === selectedDate
    );
  }, [allScheduleSlots, selectedDate]);

  const toggleDateSlot = (id: string) => {
    const opt = DATE_SLOT_OPTIONS.find((o) => o.id === id);
    if (opt && selectedSlotIds.includes(id) && bookingsOnSelectedDate.some((b) => isBookingInDateSlot(b, opt))) {
      Alert.alert(
        'Slot Locked',
        `${opt.label} already has a confirmed booking on ${selectedDate} and cannot be removed.`
      );
      return;
    }
    setSelectedSlotIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSelectAllDateSlots = () => {
    setSelectedSlotIds(DATE_SLOT_OPTIONS.map((o) => o.id));
  };

  const handleClearDateSlots = () => {
    const lockedIds = DATE_SLOT_OPTIONS.filter((opt) =>
      bookingsOnSelectedDate.some((b) => isBookingInDateSlot(b, opt))
    ).map((o) => o.id);
    setSelectedSlotIds(lockedIds);
    if (lockedIds.length > 0) {
      Alert.alert(
        'Booked Slots Preserved',
        'Time slots with confirmed bookings on this date remain locked.'
      );
    }
  };

  const handleSaveDateSlots = async () => {
    const missingBooked = DATE_SLOT_OPTIONS.find(
      (opt) =>
        bookingsOnSelectedDate.some((b) => isBookingInDateSlot(b, opt)) &&
        !selectedSlotIds.includes(opt.id)
    );
    if (missingBooked) {
      Alert.alert(
        'Schedule Conflict',
        `${missingBooked.label} has a confirmed booking on ${selectedDate} and cannot be removed.`
      );
      return;
    }
    const chosen = DATE_SLOT_OPTIONS.filter((o) => selectedSlotIds.includes(o.id))
      .sort((a, b) => a.start.localeCompare(b.start))
      .map((o) => ({ startTime: o.start, endTime: o.end }));

    setSavingSlots(true);
    try {
      const ok = await saveDateAvailability(selectedDate, chosen, null);
      if (ok) {
        Alert.alert(
          'Schedule Saved',
          chosen.length > 0
            ? `${selectedDate} availability saved (${chosen.length} slot${chosen.length === 1 ? '' : 's'}).`
            : `${selectedDate} cleared — no bookings will be scheduled on this date.`
        );
      } else {
        Alert.alert(
          'Save Failed',
          'Could not save your schedule to HomeEase servers. Please check your connection and try again.'
        );
      }
    } finally {
      setSavingSlots(false);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    await loadData();
    setRefreshing(false);
  };

  // Filter slots by status & selected date
  const filteredSlots = useMemo(() => {
    const list = Array.isArray(allScheduleSlots) ? allScheduleSlots : [];

    const todayKey = todayIstKey();
    return list.filter((slot) => {
      // The India calendar day of the booking (a UTC "...Z" time after 18:30 UTC belongs to the NEXT IST day).
      const slotDate = scheduledDateKey(slot.scheduledAt);

      if (filter === 'today') {
        return slotDate === todayKey;
      }
      if (filter === 'tomorrow') {
        return slotDate === addDaysToKey(todayKey, 1);
      }
      if (filter === 'upcoming') {
        return slotDate > todayKey;
      }
      if (filter === 'completed') {
        return slot.status?.toUpperCase() === 'COMPLETED';
      }
      if (filter === 'cancelled') {
        return slot.status?.toUpperCase() === 'CANCELLED';
      }
      // 'all' filter: filter by selected calendar date if clicked
      if (selectedDate && slotDate) {
        return slotDate === selectedDate;
      }
      return true;
    });
  }, [allScheduleSlots, filter, selectedDate]);

  // The time-off entry (blocked dates, from the backend) that covers a given India calendar day, if any.
  const timeOffCovering = (dateKey: string) =>
    (Array.isArray(timeOffList) ? timeOffList : []).find(
      (t: any) => t?.startDate && t?.endDate && String(t.startDate) <= dateKey && dateKey <= String(t.endDate)
    );

  // Open slots can only be blocked or unblocked a whole day at a time, through the REAL time-off API. (The old buttons
  // only flipped a flag in memory and marked the slot CANCELLED: the backend never knew, so bookings still arrived.)
  const handleBlockOrUnblockDay = (slot: WorkerScheduleSlot) => {
    const dateKey = scheduledDateKey(slot.scheduledAt) || selectedDate;
    const existing = timeOffCovering(dateKey);
    if (existing) {
      Alert.alert('Unblock this day?', `You will receive bookings on ${dateKey} again.`, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Unblock',
          onPress: async () => {
            const ok = await deleteWorkerTimeOff(
              String(existing.timeOffId || (existing as any).id || '')
            );
            if (!ok) Alert.alert('Not unblocked', "We couldn't update your schedule. Check your connection and try again.");
          },
        },
      ]);
      return;
    }
    Alert.alert('Block this day?', `You will not receive new bookings on ${dateKey}.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Block day',
        style: 'destructive',
        onPress: async () => {
          const ok = await addWorkerTimeOff(dateKey, dateKey, 'Blocked from schedule');
          if (!ok) Alert.alert('Not blocked', "We couldn't update your schedule. Check your connection and try again.");
        },
      },
    ]);
  };

  const handleAddTimeOff = async () => {
    // addWorkerTimeOff reports success as a boolean: only a confirmed save is announced as saved.
    const ok = await addWorkerTimeOff(selectedDate, selectedDate, timeOffReason).catch(() => false);
    if (ok) {
      setIsTimeOffModalOpen(false);
      Alert.alert('Time Off Saved', `Marked ${selectedDate} as unavailable.`);
    } else {
      Alert.alert('Time off not saved', "We couldn't reach HomeEase to block this date. Please try again.");
    }
  };

  // IST, from the booking's own time. When the backend gave no time, say so: never invent "09:00 AM - 10:00 AM".
  const formatSlotTime = (timeStr?: string) => formatIstTime(timeStr) || (timeStr && !timeStr.includes('T') ? timeStr : 'Time not set');

  const workingHoursSummary = summarizeWorkingHours(weeklySchedule as any);
  const loadError = slotsError || availabilityError;

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <CustomHeader
        showBack
        onBack={() =>
          navigation.canGoBack()
            ? navigation.goBack()
            : navigation.navigate('MainTabs', { screen: 'JobsTab' })
        }
        title="Schedule & Slots"
        subtitle={`${filteredSlots.length} slots for selected date`}
        rightAction={
          <TouchableOpacity
            style={styles.timeOffHeaderBtn}
            onPress={() => setIsTimeOffModalOpen(true)}
          >
            <Ionicons name="time-outline" size={16} color={colors.primary} />
            <Text style={styles.timeOffHeaderBtnText}>Block Time</Text>
          </TouchableOpacity>
        }
      />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            colors={[colors.primary]}
            tintColor={colors.primary}
          />
        }
      >
        {/* Horizontal Calendar Strip */}
        <SlotCalendar
          selectedDate={selectedDate}
          onSelectDate={(d) => {
            setSelectedDate(d);
            setFilter('all');
          }}
        />

        {/* Working Hours Summary Card */}
        <PremiumCard style={styles.workingHoursCard}>
          <View style={styles.workingHoursRow}>
            <View style={styles.whIconWrap}>
              <Ionicons name="calendar-outline" size={20} color={colors.primary} />
            </View>
            <View style={styles.whTextCol}>
              <Text style={styles.whTitle}>Regular Working Hours</Text>
              <Text style={styles.whSub}>
                {workingHoursSummary
                  ?? (availabilityError ? "Couldn't load your hours" : loading ? 'Loading…' : 'No working hours set')}
              </Text>
            </View>
            <TouchableOpacity
              activeOpacity={0.7}
              style={styles.whEditBtn}
              onPress={() => navigation.navigate('AvailabilitySetup', { isOnboarding: false })}
            >
              <Text style={styles.whEditText}>Edit</Text>
              <Ionicons name="chevron-forward" size={14} color={colors.primary} />
            </TouchableOpacity>
          </View>
        </PremiumCard>

        {/* Per-Date Morning / Afternoon / Evening Availability Slots */}
        <PremiumCard style={styles.dateSlotsCard}>
          <View style={styles.dateSlotsHeader}>
            <View style={{ flex: 1 }}>
              <Text style={styles.dateSlotsTitle}>Availability Slots ({selectedDate})</Text>
              <Text style={styles.dateSlotsSub}>
                Select Morning, Afternoon & Evening windows for this date
              </Text>
            </View>
          </View>

          <View style={styles.dateSlotsQuickRow}>
            <TouchableOpacity
              activeOpacity={0.75}
              style={styles.quickActionPill}
              onPress={handleSelectAllDateSlots}
            >
              <Text style={styles.quickActionText}>Select All Slots</Text>
            </TouchableOpacity>
            <TouchableOpacity
              activeOpacity={0.75}
              style={[styles.quickActionPill, styles.quickActionClear]}
              onPress={handleClearDateSlots}
            >
              <Text style={styles.quickActionClearText}>Clear Selection</Text>
            </TouchableOpacity>
          </View>

          {SLOT_PERIODS.map((period) => (
            <View key={period} style={styles.periodGroup}>
              <Text style={styles.periodTitle}>{period}</Text>
              <View style={styles.periodChipsRow}>
                {DATE_SLOT_OPTIONS.filter((o) => o.period === period).map((opt) => {
                  const active = selectedSlotIds.includes(opt.id);
                  const booked = bookingsOnSelectedDate.some((b) => isBookingInDateSlot(b, opt));
                  return (
                    <TouchableOpacity
                      key={opt.id}
                      activeOpacity={0.8}
                      onPress={() => toggleDateSlot(opt.id)}
                      style={[
                        styles.dateSlotChip,
                        active && styles.dateSlotChipActive,
                        booked && styles.dateSlotChipLocked,
                      ]}
                    >
                      <Text
                        style={[
                          styles.dateSlotChipText,
                          active && styles.dateSlotChipTextActive,
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          ))}

          <PrimaryButton
            title={savingSlots ? 'Saving Schedule...' : 'Save Schedule'}
            onPress={() => {
              void handleSaveDateSlots();
            }}
            loading={savingSlots}
            disabled={savingSlots}
            style={{ marginTop: spacing.sm }}
          />
        </PremiumCard>

        {/* Filter Chips */}
        <View style={styles.filtersRow}>
          {(['all', 'today', 'tomorrow', 'upcoming', 'completed', 'cancelled'] as const).map((tab) => {
            const isActive = filter === tab;
            return (
              <TouchableOpacity
                key={tab}
                activeOpacity={0.8}
                onPress={() => setFilter(tab)}
                style={[styles.filterChip, isActive && styles.filterChipActive]}
              >
                <Text style={[styles.filterChipText, isActive && styles.filterChipTextActive]}>
                  {tab.charAt(0).toUpperCase() + tab.slice(1)}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Slots List or Empty State */}
        <SectionHeader
          title="Daily Booking Slots"
          subtitle={`Showing slots on ${selectedDate}`}
          badge={filteredSlots.length}
        />

        {!loading && loadError ? (
          <PremiumCard style={styles.emptyCardWrap}>
            <EmptyState
              iconName="alert-circle-outline"
              title="Couldn't load your schedule"
              description={`${loadError} Check your connection and try again.`}
              actionTitle="Retry"
              onActionPress={() => {
                void loadData();
              }}
            />
          </PremiumCard>
        ) : null}

        {loading ? (
          <SkeletonCardList count={3} />
        ) : slotsError && filteredSlots.length === 0 ? null : filteredSlots.length === 0 ? (
          <PremiumCard style={styles.emptyCardWrap}>
            <EmptyState
              iconName="calendar-outline"
              title="No Slots Scheduled"
              description={`There are no bookings or scheduled slots on this day. Tap below to adjust working hours.`}
              actionTitle="Configure Hours"
              onActionPress={() =>
                navigation.navigate('AvailabilitySetup', { isOnboarding: false })
              }
            />
          </PremiumCard>
        ) : (
          filteredSlots.map((slot, index) => {
            const isBooked = !!slot.bookingId;
            const isAvailable = slot.isAvailable ?? true;

            if (isBooked) {
              const startText = formatSlotTime(slot.scheduledAt);
              const endText = slot.scheduledEndAt ? formatIstTime(slot.scheduledEndAt) : '';
              const slotDur = Number(
                (slot.confirmedDurationMinutes || slot.slotDurationMins || 0) +
                  (slot.extendedDurationMinutes || 0)
              );
              const windowSummary = [
                endText ? `${startText} – ${endText}` : startText,
                slotDur > 0 ? formatReadableDuration(slotDur) : slot.timeWindow,
                slot.bufferDurationMinutes ? `+${slot.bufferDurationMinutes}m buffer` : '',
              ]
                .filter(Boolean)
                .join(' · ');

              return (
                <ScheduledBookingCard
                  key={slot.bookingId || `slot-${index}`}
                  bookingId={slot.bookingId || ''}
                  serviceName={slot.serviceName || 'Home Service'}
                  customerName={slot.customerName}
                  customerPhone={slot.customerPhone}
                  scheduledTime={windowSummary}
                  scheduledDate={scheduledDateKey(slot.scheduledAt) || selectedDate}
                  durationMins={slotDur > 0 ? slotDur : undefined}
                  locality={slot.address || 'Customer Location'}
                  status={slot.status || 'CONFIRMED'}
                  payoutAmount={slot.workerPayout != null ? Number(slot.workerPayout) : undefined}
                  onPress={() => {
                    if (slot.bookingId) {
                      navigation.navigate('JobDetails', { bookingId: slot.bookingId });
                    }
                  }}
                  style={{ marginBottom: spacing.md }}
                />
              );
            }

            return (
              <PremiumCard key={`slot-${index}`} style={styles.slotCard}>
                <View style={styles.slotTopRow}>
                  <View style={styles.timeTag}>
                    <Ionicons name="time-outline" size={15} color={colors.primary} />
                    <Text style={styles.timeText}>
                      {formatSlotTime(slot.scheduledAt)}
                    </Text>
                  </View>

                  <View
                    style={[
                      styles.statusPill,
                      isAvailable ? styles.statusPillAvailable : styles.statusPillBlocked,
                    ]}
                  >
                    <Text
                      style={[
                        styles.statusPillText,
                        isAvailable ? styles.statusPillTextAvailable : styles.statusPillTextBlocked,
                      ]}
                    >
                      {isAvailable ? 'AVAILABLE' : 'BLOCKED'}
                    </Text>
                  </View>
                </View>

                <View style={styles.availableSlotContent}>
                  <Text style={styles.openSlotText}>
                    {isAvailable
                      ? 'Open for customer instant or scheduled booking'
                      : 'Blocked - No bookings will be assigned in this hour'}
                  </Text>
                  <TouchableOpacity
                    activeOpacity={0.7}
                    style={[styles.toggleSlotBtn, !isAvailable && styles.toggleSlotBtnEnable]}
                    onPress={() => handleBlockOrUnblockDay(slot)}
                  >
                    <Text style={[styles.toggleSlotBtnText, !isAvailable && styles.toggleSlotBtnTextEnable]}>
                      {timeOffCovering(scheduledDateKey(slot.scheduledAt) || selectedDate) ? 'Unblock day' : 'Block day'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </PremiumCard>
            );
          })
        )}
      </ScrollView>

      {/* Block Time-off Modal */}
      <Modal visible={isTimeOffModalOpen} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Block Time Off</Text>
              <TouchableOpacity onPress={() => setIsTimeOffModalOpen(false)}>
                <Ionicons name="close" size={22} color={colors.textPrimary} />
              </TouchableOpacity>
            </View>

            <Text style={styles.modalDateInfo}>
              Date selected: <Text style={{ fontWeight: '700' }}>{selectedDate}</Text>
            </Text>

            <Text style={styles.inputLabel}>Reason for Time Off</Text>
            {(['Personal Work', 'Vehicle Maintenance', 'Emergency / Health', 'Day Off'] as const).map(
              (reason) => {
                const isSelected = timeOffReason === reason;
                return (
                  <TouchableOpacity
                    key={reason}
                    activeOpacity={0.8}
                    onPress={() => setTimeOffReason(reason)}
                    style={[styles.reasonOption, isSelected && styles.reasonOptionSelected]}
                  >
                    <Ionicons
                      name={isSelected ? 'radio-button-on' : 'radio-button-off'}
                      size={18}
                      color={isSelected ? colors.primary : colors.textMuted}
                    />
                    <Text style={[styles.reasonText, isSelected && styles.reasonTextSelected]}>
                      {reason}
                    </Text>
                  </TouchableOpacity>
                );
              }
            )}

            <View style={styles.modalActionsRow}>
              <SecondaryButton
                title="Cancel"
                onPress={() => setIsTimeOffModalOpen(false)}
                style={{ flex: 1 }}
              />
              <PrimaryButton
                title="Confirm Block"
                onPress={handleAddTimeOff}
                style={{ flex: 1.2 }}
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
    paddingBottom: spacing.xxl,
  },
  timeOffHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primarySoft,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: borderRadius.md,
    gap: 4,
  },
  timeOffHeaderBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primary,
  },
  workingHoursCard: {
    marginVertical: spacing.md,
    padding: spacing.md,
  },
  workingHoursRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  whIconWrap: {
    width: 38,
    height: 38,
    borderRadius: borderRadius.md,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  whTextCol: {
    flex: 1,
    marginLeft: spacing.md,
  },
  whTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  whSub: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  whEditBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  whEditText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.primary,
    marginRight: 2,
  },
  filtersRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: spacing.lg,
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: borderRadius.full,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.border,
  },
  filterChipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  filterChipTextActive: {
    color: '#FFFFFF',
  },
  emptyCardWrap: {
    padding: spacing.xl,
    alignItems: 'center',
  },
  slotCard: {
    marginBottom: spacing.md,
    padding: spacing.md,
  },
  slotTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  timeTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  timeText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  statusPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: borderRadius.full,
  },
  statusPillBooked: {
    backgroundColor: colors.primarySoft,
  },
  statusPillAvailable: {
    backgroundColor: '#E4F7EF',
  },
  statusPillBlocked: {
    backgroundColor: colors.surfaceAlt,
  },
  statusPillText: {
    fontSize: 10,
    fontWeight: '800',
  },
  statusPillTextBooked: {
    color: colors.primary,
  },
  statusPillTextAvailable: {
    color: '#087758',
  },
  statusPillTextBlocked: {
    color: colors.textSecondary,
  },
  slotDetails: {
    marginTop: spacing.md,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
  },
  serviceName: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 4,
  },
  customerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
  },
  customerName: {
    fontSize: 13,
    color: colors.textSecondary,
  },
  addressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
  },
  addressText: {
    fontSize: 12,
    color: colors.textSecondary,
    flex: 1,
  },
  availableSlotContent: {
    marginTop: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  openSlotText: {
    fontSize: 12,
    color: colors.textSecondary,
    flex: 1,
    marginRight: spacing.md,
  },
  toggleSlotBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: borderRadius.sm,
    backgroundColor: colors.surfaceAlt,
  },
  toggleSlotBtnEnable: {
    backgroundColor: colors.primarySoft,
  },
  toggleSlotBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  toggleSlotBtnTextEnable: {
    color: colors.primary,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(23, 36, 58, 0.65)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: borderRadius.xl,
    borderTopRightRadius: borderRadius.xl,
    padding: spacing.xl,
    paddingBottom: spacing.huge,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  modalDateInfo: {
    fontSize: 13,
    color: colors.textSecondary,
    marginBottom: spacing.lg,
  },
  inputLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textPrimary,
    marginBottom: spacing.sm,
  },
  reasonOption: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.md,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: spacing.sm,
    gap: spacing.sm,
  },
  reasonOptionSelected: {
    borderColor: colors.primary,
    backgroundColor: colors.primarySoft,
  },
  reasonText: {
    fontSize: 14,
    color: colors.textSecondary,
  },
  reasonTextSelected: {
    color: colors.primary,
    fontWeight: '600',
  },
  modalActionsRow: {
    flexDirection: 'row',
    gap: spacing.md,
    marginTop: spacing.lg,
  },
  dateSlotsCard: {
    marginBottom: spacing.md,
    padding: spacing.md,
  },
  dateSlotsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  dateSlotsTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  dateSlotsSub: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  dateSlotsQuickRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  quickActionPill: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: borderRadius.full,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primary,
  },
  quickActionText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.primary,
  },
  quickActionClear: {
    backgroundColor: '#F8FAFC',
    borderColor: colors.border,
  },
  quickActionClearText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  periodGroup: {
    marginBottom: spacing.sm,
  },
  periodTitle: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
    marginBottom: 6,
  },
  periodChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  dateSlotChip: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: '#FFFFFF',
  },
  dateSlotChipActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primary,
  },
  dateSlotChipLocked: {
    borderColor: '#0F766E',
  },
  dateSlotChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  dateSlotChipTextActive: {
    color: '#FFFFFF',
  },
});

export default SlotsScreen;
