import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  ScrollView,
  RefreshControl,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAppNavigation as useNavigation } from '../../navigation/useAppNavigation';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../../theme/colors';
import { spacing } from '../../theme/spacing';
import { CustomHeader } from '../../components/CustomHeader';
import { BookingCard } from '../../components/BookingCard';
import { EmptyState } from '../../components/EmptyState';
import { useApp } from '../../state/AppContext';
import { resolveBookingUuid } from '../../utils/uuid';
import { Job } from '../../types';
import { addDaysToKey, scheduledDateKey, todayIstKey, summarizeWorkingHours } from '../../utils/schedule';

type TabType = 'Upcoming' | 'Instant' | 'Completed' | 'All';

export const JobsTabScreen: React.FC = () => {
  const navigation = useNavigation();
  const {
    jobRequests,
    activeJob,
    completedJobs,
    acceptJob,
    rejectJob,
    fetchJobRequests,
    fetchSchedules,
    weeklySchedule,
  } = useApp();

  const [activeTab, setActiveTab] = useState<TabType>('Upcoming');
  const [selectedDate, setSelectedDate] = useState('');
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([
        fetchJobRequests().catch(() => { }),
        fetchSchedules().catch(() => { }),
      ]);
    } finally {
      setIsRefreshing(false);
    }
  };

  const isScheduled = (j: Job) => j.bookingType === 'SCHEDULED' || (!j.bookingType && !!j.scheduledAt);
  const today = todayIstKey();
  const dateOptions = Array.from({ length: 5 }, (_, i) => addDaysToKey(today, i));
  const shift = summarizeWorkingHours(weeklySchedule);

  const getDedupedAllJobs = (): Job[] => {
    const seen = new Set<string>();
    const deduped: Job[] = [];
    for (const job of [
      ...(activeJob ? [activeJob] : []),
      ...jobRequests,
      ...completedJobs,
    ]) {
      const key = job.bookingId || job.id;
      if (!seen.has(key)) {
        seen.add(key);
        deduped.push(job);
      }
    }
    return deduped;
  };

  const allJobs = getDedupedAllJobs();
  const upcoming = allJobs.filter(j => isScheduled(j) && j.status !== 'completed' && j.status !== 'cancelled');
  const instant = allJobs.filter(j => !isScheduled(j) && j.status !== 'completed' && j.status !== 'cancelled');
  const tabs: { key: TabType; label: string; count: number }[] = [
    { key: 'Upcoming', label: 'Upcoming', count: upcoming.length },
    { key: 'Instant', label: 'Instant', count: instant.length },
    { key: 'Completed', label: 'Completed', count: completedJobs.length },
    { key: 'All', label: 'All', count: allJobs.length },
  ];
  const jobsToDisplay = activeTab === 'Upcoming'
    ? upcoming.filter(j => !selectedDate || scheduledDateKey(j.scheduledAt) === selectedDate)
    : activeTab === 'Instant' ? instant : activeTab === 'Completed' ? completedJobs : allJobs;

  const handleJobPress = (item: Job) => {
    const isOngoing =
      item.status === 'started' ||
      item.status === 'accepted' ||
      item.status === 'travelling' ||
      item.status === 'arrived';

    if (isOngoing) {
      const bookingId = resolveBookingUuid(item.bookingId, item.id);
      navigation.navigate('ActiveJob', { job: { ...item, bookingId }, bookingId });
    } else {
      navigation.navigate('JobDetails', { job: item });
    }
  };

  const handleAccept = async (item: Job) => {
    const bookingId = resolveBookingUuid(item.bookingId, item.id);
    try {
      await acceptJob(bookingId);
      navigation.navigate('ActiveJob', {
        job: { ...item, id: bookingId, bookingId, status: 'accepted' },
        bookingId,
      });
    } catch (err: any) {
      if (err?.status === 409 || err?.isConflict) {
        Alert.alert(
          'Job Already Accepted',
          'Another nearby partner accepted this request faster.'
        );
      } else {
        Alert.alert('Notice', err?.message || 'Failed to accept booking.');
      }
    }
  };

  const handleReject = (item: Job) => {
    const bookingId = resolveBookingUuid(item.bookingId, item.id);
    rejectJob(bookingId);
  };

  const handleNavigate = (item: Job) => {
    navigation.navigate('NavigationTracking', { job: item });
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* Top Header */}
      <CustomHeader
        title="My Jobs & Schedule"
        subtitle={activeJob ? '1 active job' : `${jobRequests.length} pending requests`}
        rightAction={
          <TouchableOpacity
            style={styles.headerRefreshBtn}
            onPress={() => navigation.navigate('MainTabs', { screen: 'SlotsTab' })}
            accessibilityLabel="Open full schedule"
            activeOpacity={0.7}
          >
            <Ionicons name="calendar-outline" size={21} color={colors.primary} />
          </TouchableOpacity>
        }
      />

      {/* Filter Tabs Bar */}
      <View style={styles.tabsWrapper}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tabsContent}
        >
          {tabs.map((tab) => {
            const isActive = activeTab === tab.key;
            return (
              <TouchableOpacity
                key={tab.key}
                onPress={() => { setActiveTab(tab.key); setSelectedDate(''); }}
                accessibilityRole="tab"
                accessibilityState={{ selected: isActive }}
                style={[styles.tabChip, isActive && styles.tabChipActive]}
                activeOpacity={0.75}
              >
                <Text style={[styles.tabLabel, isActive && styles.tabLabelActive]}>
                  {tab.label}
                </Text>
                <View
                  style={[
                    styles.tabBadge,
                    isActive ? styles.tabBadgeActive : styles.tabBadgeInactive,
                  ]}
                >
                  <Text
                    style={[
                      styles.tabBadgeText,
                      isActive ? styles.tabBadgeTextActive : styles.tabBadgeTextInactive,
                    ]}
                  >
                    {tab.count}
                  </Text>
                </View>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      {activeTab === 'Upcoming' && (
        <View style={styles.schedulePanel}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.dateRow}>
            {['', ...dateOptions].map((date, i) => (
              <TouchableOpacity key={date || 'all'} style={[styles.dateChip, selectedDate === date && styles.dateSelected]}
                onPress={() => setSelectedDate(date)} accessibilityRole="button" accessibilityState={{ selected: selectedDate === date }}>
                <Text style={[styles.dateLabel, selectedDate === date && styles.dateLabelSelected]}>
                  {i === 0 ? 'All dates' : i === 1 ? 'Today' : i === 2 ? 'Tomorrow' : new Date(date + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' })}
                </Text>
                {date ? <Text style={styles.dateNumber}>{date.slice(8)}/{date.slice(5, 7)}</Text> : null}
              </TouchableOpacity>
            ))}
          </ScrollView>
          {shift ? <View style={styles.shiftRow}><Ionicons name="time-outline" size={16} color={colors.primary} /><Text style={styles.shiftText}>{shift}</Text></View> : null}
        </View>
      )}

      {/* Main Jobs List */}
      <FlatList
        data={jobsToDisplay}
        keyExtractor={(item) => item.bookingId || item.id}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={handleRefresh}
            colors={[colors.primary]}
            tintColor={colors.primary}
          />
        }
        renderItem={({ item }) => (
          <BookingCard
            job={item}
            onPress={() => handleJobPress(item)}
            onAccept={() => handleAccept(item)}
            onReject={() => handleReject(item)}
            onNavigate={() => handleNavigate(item)}
          />
        )}
        ListEmptyComponent={
          <EmptyState
            icon="briefcase-outline"
            title={`No ${activeTab} Jobs`}
            description={activeTab === 'Upcoming' ? 'No scheduled jobs for this selection. Open the calendar for your full schedule.' :
              activeTab === 'Instant' ? 'No instant jobs right now. Stay online to receive requests.' : 'No bookings in this view.'}
            actionLabel="Refresh jobs"
            onAction={handleRefresh}
          />
        }
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  headerRefreshBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabsWrapper: {
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  tabsContent: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: spacing.xs,
    flexDirection: 'row',
  },
  tabChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.xs + 3,
    borderRadius: 10,
    minHeight: 44,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.surfaceAlt,
  },
  tabChipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  tabLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
    marginRight: 6,
  },
  tabLabelActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  tabBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 10,
    minWidth: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBadgeActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.25)',
  },
  tabBadgeInactive: {
    backgroundColor: colors.primaryLight,
  },
  tabBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  tabBadgeTextActive: {
    color: '#FFFFFF',
  },
  tabBadgeTextInactive: {
    color: colors.primary,
  },
  schedulePanel: { backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.border },
  dateRow: { paddingHorizontal: spacing.md, paddingVertical: 8, gap: 6 },
  dateChip: { minWidth: 66, minHeight: 54, paddingHorizontal: 9, paddingVertical: 8, borderRadius: 10, justifyContent: 'center', alignItems: 'center' },
  dateSelected: { backgroundColor: colors.primaryLight },
  dateLabel: { fontSize: 13, color: colors.textSecondary, fontWeight: '600' },
  dateLabelSelected: { color: colors.primary, fontWeight: '700' },
  dateNumber: { fontSize: 11, color: colors.textSecondary, marginTop: 3 },
  shiftRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, paddingBottom: 10, gap: 7 },
  shiftText: { flex: 1, color: colors.textSecondary, fontSize: 12, lineHeight: 17 },
  listContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xxl,
  },
});

export default JobsTabScreen;
