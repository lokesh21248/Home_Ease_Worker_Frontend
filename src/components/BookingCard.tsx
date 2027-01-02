import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import { borderRadius, shadows } from '../theme/spacing';
import { Job } from '../types';
import { PrimaryButton } from './PrimaryButton';
import { SecondaryButton } from './SecondaryButton';

interface BookingCardProps {
  job: Job;
  onPress: () => void;
  onAccept?: () => void;
  onReject?: () => void;
  onNavigate?: () => void;
}

export const BookingCard: React.FC<BookingCardProps> = ({
  job,
  onPress,
  onAccept,
  onReject,
  onNavigate,
}) => {
  const isRequested = job.status === 'requested';
  const isActive =
    job.status === 'accepted' ||
    job.status === 'travelling' ||
    job.status === 'arrived' ||
    job.status === 'started';
  const isCompleted = job.status === 'completed';

  const getStatusBadge = () => {
    switch (job.status) {
      case 'requested':
        return job.bookingType === 'SCHEDULED' ? { label: 'Open to Claim', bg: colors.warningLight, text: colors.warning } : { label: 'New Request', bg: colors.primarySoft, text: colors.primary };
      case 'accepted':
        return job.bookingType === 'SCHEDULED' ? { label: 'Scheduled', bg: colors.successLight, text: colors.success } : { label: 'Accepted', bg: colors.primarySoft, text: colors.primary };
      case 'travelling':
        return { label: 'On The Way', bg: '#EAF0FA', text: colors.primary };
      case 'arrived':
        return { label: 'Arrived', bg: '#E4F7EF', text: '#087758' };
      case 'started':
        return { label: 'In Progress', bg: '#E4F7EF', text: '#087758' };
      case 'completed':
        return { label: 'Completed', bg: '#E4F7EF', text: '#087758' };
      case 'cancelled':
        return { label: 'Cancelled', bg: '#FEF2F2', text: '#DC2626' };
      default:
        return { label: ((job.status as any) || 'REQUESTED').toUpperCase(), bg: colors.surfaceAlt, text: colors.textSecondary };
    }
  };

  const badge = getStatusBadge();

  const scheduled =
    job.bookingType === 'SCHEDULED' ||
    String(job.bookingType || '').trim().toUpperCase() === 'SCHEDULED';
  const amount = Number.isFinite(job.netPayout) ? '₹' + job.netPayout.toLocaleString('en-IN') : 'Not available';
  const duration = job.estimatedDuration;
  return (
    <TouchableOpacity activeOpacity={0.9} onPress={onPress} style={styles.card} accessibilityRole="button">
      <View style={styles.headerRow}>
        <View style={styles.scheduleRow}>
          <Ionicons name={scheduled ? 'calendar-outline' : 'time-outline'} size={18} color={colors.primary} />
          <Text style={styles.scheduleText}>{[job.scheduledDate, job.scheduledTime].filter(Boolean).join(' · ') || (scheduled ? 'Scheduled' : 'Instant')}</Text>
        </View>
        <View style={[styles.statusBadge, { backgroundColor: badge.bg }]}>
          <Text style={[styles.statusBadgeText, { color: badge.text }]}>{badge.label}</Text>
        </View>
      </View>
      <Text style={styles.serviceName}>{job.serviceName}{duration ? ' (' + duration + ')' : ''}</Text>
      {!!job.instructions && <Text style={styles.instructions} numberOfLines={2}>{job.instructions}</Text>}
      <View style={styles.locationRow}>
        <Ionicons name="location-outline" size={17} color={colors.textSecondary} />
        <Text style={styles.addressText}>
          {job.location.address}
          {!scheduled && job.location.distanceKm != null && job.location.distanceKm > 0
            ? ' · ' + job.location.distanceKm + ' km away'
            : ''}
        </Text>
      </View>
      <View style={styles.divider} />
      <View style={styles.payoutRow}>
        <Ionicons name="wallet-outline" size={20} color={colors.success} />
        <Text style={styles.payoutValue}>{isCompleted ? 'Payout' : 'Earn'} {amount}</Text>
        <Text style={styles.jobIdText}>{job.jobId}</Text>
      </View>
      {isRequested && !scheduled && (onAccept || onReject) ? (
        <View style={styles.actionsRow}>
          {onReject ? <SecondaryButton title="Decline" size="sm" onPress={onReject} style={styles.actionBtn} /> : null}
          {onAccept ? <PrimaryButton title="Accept Job" size="sm" onPress={onAccept} style={styles.actionBtn} /> : null}
        </View>
      ) : null}
      {isActive ? (
        <View style={styles.actionsRow}>
          {!scheduled && onNavigate ? <SecondaryButton title="Directions" size="sm" onPress={onNavigate} style={styles.actionBtn} /> : null}
          <PrimaryButton title={scheduled ? 'View Appointment' : 'View Job'} size="sm" onPress={onPress} style={styles.actionBtn} />
        </View>
      ) : null}
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: 14, borderWidth: 1, borderColor: colors.border, padding: 14, marginBottom: 12, ...shadows.sm },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 },
  scheduleRow: { flexDirection: 'row', alignItems: 'center', gap: 7, flex: 1, minWidth: 0 },
  scheduleText: { fontSize: 13, fontWeight: '700', color: colors.textPrimary, flex: 1 },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 5, borderRadius: borderRadius.full, maxWidth: '42%' },
  statusBadgeText: { fontSize: 11, fontWeight: '700', textAlign: 'center' },
  serviceName: { fontSize: 17, fontWeight: '700', color: colors.textPrimary, lineHeight: 23 },
  instructions: { fontSize: 13, color: colors.textSecondary, lineHeight: 19, marginTop: 4 },
  locationRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 7, marginTop: 8 },
  addressText: { flex: 1, color: colors.textSecondary, fontSize: 13, lineHeight: 19 },
  divider: { height: 1, backgroundColor: colors.border, marginVertical: 12 },
  payoutRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  payoutValue: { flex: 1, color: colors.textPrimary, fontSize: 19, fontWeight: '800' },
  jobIdText: { fontSize: 11, color: colors.textSecondary },
  actionsRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  actionBtn: { flex: 1, minHeight: 44, paddingHorizontal: 8 },
});
export default BookingCard;
