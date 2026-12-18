import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Switch,
  ActivityIndicator,
  Alert,
  ViewStyle,
} from 'react-native';
import { colors } from '../theme/colors';
import { borderRadius, spacing, shadows } from '../theme/spacing';
import { typography } from '../theme/typography';
import type { AvailabilityView } from '../services/workerEligibility';

interface AvailabilityToggleProps {
  /**
   * What to show, derived from the BACKEND's eligibility verdict (describeAvailability). The switch position is
   * `view.switchOn`: it is on only when the backend confirms the partner is online.
   */
  view: AvailabilityView;
  onToggle: () => Promise<void> | void;
  isLoading?: boolean;
  style?: ViewStyle;
}

export const AvailabilityToggle: React.FC<AvailabilityToggleProps> = ({
  view,
  onToggle,
  isLoading = false,
  style,
}) => {
  const [internalLoading, setInternalLoading] = useState(false);
  const lastToggleTimeRef = React.useRef<number>(0);

  const handleToggle = async () => {
    const now = Date.now();
    if (now - lastToggleTimeRef.current < 450) return;
    if (isLoading || internalLoading) return;

    lastToggleTimeRef.current = now;
    setInternalLoading(true);
    try {
      await onToggle();
    } catch (e: any) {
      console.warn('[AvailabilityToggle] toggle error:', e);
      Alert.alert('Unable to change availability', e?.message || 'Check your connection and try again.');
    } finally {
      setInternalLoading(false);
    }
  };

  const busy = isLoading || internalLoading;
  const dotColor =
    view.tone === 'ready' ? colors.success
      : view.tone === 'warning' ? colors.warning
        : colors.textMuted;
  // Until the backend has answered there is nothing to switch.
  const switchDisabled = view.tone === 'unknown';

  return (
    <View style={[styles.card, view.switchOn && styles.onlineCard, style]}>
      <View style={styles.topRow}>
        <View style={styles.leftCol}>
          <View style={styles.statusRow}>
            <View style={[styles.pulseDot, { backgroundColor: dotColor }]} />
            <Text style={styles.statusLabel} accessibilityLiveRegion="polite">
              {view.label}
            </Text>
          </View>
          <Text style={styles.subtext}>{view.subtext}</Text>
        </View>

        <View style={styles.switchWrapper}>
          {busy ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <Switch
              accessibilityLabel="Receive bookings"
              accessibilityHint="Turn your availability on or off"
              value={view.switchOn}
              disabled={switchDisabled}
              onValueChange={handleToggle}
              trackColor={{ false: '#D1D5DB', true: colors.primary }}
              thumbColor="#FFFFFF"
              ios_backgroundColor="#D1D5DB"
            />
          )}
        </View>
      </View>

      {view.missing.length > 1 ? (
        <View style={styles.missingList}>
          {view.missing.map((m) => (
            <Text key={m.code} style={styles.missingItem}>
              {`• ${m.message}`}
            </Text>
          ))}
        </View>
      ) : null}

    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: borderRadius.lg,
    padding: spacing.xl,
    minHeight: 112,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadows.sm,
  },
  onlineCard: {
    backgroundColor: colors.primarySoft,
    borderColor: colors.primary,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  leftCol: {
    flex: 1,
    paddingRight: spacing.md,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.xs,
  },
  pulseDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: spacing.sm,
  },
  statusLabel: {
    fontSize: 20,
    fontWeight: '800',
    flexShrink: 1,
    letterSpacing: 0.1,
    color: colors.textPrimary,
  },
  subtext: {
    fontSize: typography.fontSize.sm,
    fontFamily: typography.fontFamily.regular,
    color: colors.textSecondary,
    lineHeight: 21,
  },
  switchWrapper: {
    minWidth: 50,
    alignItems: 'center',
    justifyContent: 'center',
  },
  missingList: {
    marginTop: spacing.sm,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
  },
  missingItem: {
    fontSize: typography.fontSize.sm,
    fontFamily: typography.fontFamily.regular,
    color: colors.textSecondary,
    lineHeight: 20,
  },
});

export default AvailabilityToggle;
