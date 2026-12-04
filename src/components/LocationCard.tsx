import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ViewStyle,
} from 'react-native';
import { MapPin, Navigation, Phone } from 'lucide-react-native';
import { colors } from '../theme/colors';
import { borderRadius, spacing, shadows } from '../theme/spacing';
import { typography } from '../theme/typography';

interface LocationCardProps {
  address: string;
  pincode?: string;
  distanceKm?: number;
  etaMinutes?: number;
  onNavigate?: () => void;
  onInAppNavigate?: () => void;
  onCall?: () => void;
  customerPhone?: string;
  style?: ViewStyle;
}

export const LocationCard: React.FC<LocationCardProps> = ({
  address,
  pincode,
  distanceKm,
  etaMinutes,
  onNavigate,
  onInAppNavigate,
  onCall,
  customerPhone,
  style,
}) => {
  // Show only real numbers. The booking mapper supplies null (unknown ETA) and 0 (unknown distance), which used to
  // print as "~null mins" and "0.0 km": an unknown value is simply not shown.
  const hasDistance = typeof distanceKm === 'number' && Number.isFinite(distanceKm) && distanceKm > 0;
  const hasEta = typeof etaMinutes === 'number' && Number.isFinite(etaMinutes) && etaMinutes > 0;
  return (
    <View style={[styles.card, style]}>
      {/* Header with Distance / ETA pill */}
      <View style={styles.headerRow}>
        <View style={styles.titleRow}>
          <MapPin size={18} color={colors.primary} />
          <Text style={styles.cardTitle}>Customer Destination</Text>
        </View>

        {(hasDistance || hasEta) && (
          <View style={styles.etaPill}>
            <Navigation size={11} color={colors.primary} />
            <Text style={styles.etaText}>
              {hasDistance ? `${distanceKm!.toFixed(1)} km` : ''}
              {hasDistance && hasEta ? ' • ' : ''}
              {hasEta ? `~${etaMinutes} mins` : ''}
            </Text>
          </View>
        )}
      </View>

      {/* Address */}
      <Text style={styles.addressText}>{address || 'Customer location details'}</Text>
      {pincode && <Text style={styles.pincodeText}>PIN Code: {pincode}</Text>}

      {/* Action Buttons */}
      <View style={styles.actionsRow}>
        {onNavigate && (
          <TouchableOpacity
            style={styles.navBtn}
            onPress={onNavigate}
            activeOpacity={0.85}
          >
            <Navigation size={15} color={colors.textInverse} />
            <Text style={styles.navBtnText}>Directions (Maps)</Text>
          </TouchableOpacity>
        )}

        {onCall && (
          <TouchableOpacity
            style={styles.callBtn}
            onPress={onCall}
            activeOpacity={0.8}
          >
            <Phone size={15} color={colors.primary} />
            <Text style={styles.callBtnText}>Call Customer</Text>
          </TouchableOpacity>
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
    borderWidth: 1,
    borderColor: colors.border,
    ...shadows.sm,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  cardTitle: {
    fontSize: typography.fontSize.sm,
    fontFamily: typography.fontFamily.bold,
    color: colors.textPrimary,
  },
  etaPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.secondary,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: borderRadius.xs,
    gap: 4,
  },
  etaText: {
    fontSize: 11,
    fontFamily: typography.fontFamily.semiBold,
    color: colors.primary,
  },
  addressText: {
    fontSize: typography.fontSize.sm,
    fontFamily: typography.fontFamily.medium,
    color: colors.textPrimary,
    lineHeight: 20,
    marginTop: 2,
  },
  pincodeText: {
    fontSize: typography.fontSize.xs,
    fontFamily: typography.fontFamily.regular,
    color: colors.textSecondary,
    marginTop: 4,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.md,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
  },
  inAppNavBtn: {
    flex: 1.2,
    height: 42,
    borderRadius: borderRadius.md,
    backgroundColor: colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  inAppNavBtnText: {
    fontSize: typography.fontSize.xs,
    fontFamily: typography.fontFamily.bold,
    color: colors.textInverse,
  },
  navBtn: {
    flex: 1,
    height: 42,
    borderRadius: borderRadius.md,
    backgroundColor: colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  navBtnSecondary: {
    backgroundColor: colors.secondary,
    borderWidth: 1,
    borderColor: colors.border,
  },
  navBtnText: {
    fontSize: typography.fontSize.xs,
    fontFamily: typography.fontFamily.bold,
    color: colors.textInverse,
  },
  navBtnSecondaryText: {
    color: colors.primary,
  },
  callBtn: {
    flex: 0.9,
    height: 42,
    borderRadius: borderRadius.md,
    backgroundColor: colors.secondary,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  callBtnText: {
    fontSize: typography.fontSize.xs,
    fontFamily: typography.fontFamily.bold,
    color: colors.primary,
  },
});

export default LocationCard;

