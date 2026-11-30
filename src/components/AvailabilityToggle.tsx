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

interface AvailabilityToggleProps {
  isOnline: boolean;
  onToggle: () => Promise<void> | void;
  isLoading?: boolean;
  style?: ViewStyle;
}

export const AvailabilityToggle: React.FC<AvailabilityToggleProps> = ({
  isOnline,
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

  return (
    <View style={[styles.card, style]}>
      <View style={styles.leftCol}>
        <View style={styles.statusRow}>
          <View
            style={[
              styles.pulseDot,
              { backgroundColor: isOnline ? colors.success : colors.textMuted },
            ]}
          />
          <Text style={styles.statusLabel}>
            {isOnline ? 'Online · Receiving jobs' : 'Offline · Not receiving jobs'}
          </Text>
        </View>

        <Text style={styles.subtext}>
          {isOnline
            ? 'You can receive matching service requests.'
            : 'Turn on when you are ready to accept bookings.'}
        </Text>
      </View>

      <View style={styles.switchWrapper}>
        {busy ? (
          <ActivityIndicator size="small" color={colors.primary} />
        ) : (
          <Switch
            accessibilityLabel="Receive bookings"
            accessibilityHint="Turn your availability on or off"
            value={isOnline}
            onValueChange={handleToggle}
            trackColor={{ false: '#D1D5DB', true: colors.primary }}
            thumbColor="#FFFFFF"
            ios_backgroundColor="#D1D5DB"
          />
        )}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: borderRadius.lg,
    padding: spacing.lg,
    minHeight: 98,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: colors.border,
    ...shadows.sm,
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
    fontSize: typography.fontSize.xs,
    fontFamily: typography.fontFamily.bold,
    letterSpacing: 0.1,
    color: colors.textPrimary,
  },
  subtext: {
    fontSize: typography.fontSize.sm,
    fontFamily: typography.fontFamily.regular,
    color: colors.textSecondary,
    lineHeight: 18,
  },
  switchWrapper: {
    minWidth: 50,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export default AvailabilityToggle;
