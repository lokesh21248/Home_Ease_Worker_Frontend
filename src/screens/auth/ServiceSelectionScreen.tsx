import React, { useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  TextInput,
  Image,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { RootStackParamList } from '../../navigation/types';
import { colors } from '../../theme/colors';
import { borderRadius, shadows, spacing } from '../../theme/spacing';
import { typography } from '../../theme/typography';
import { CustomHeader } from '../../components/CustomHeader';
import { PrimaryButton } from '../../components/PrimaryButton';
import { useApp } from '../../state/AppContext';
import { isAuthRequiredError, promptOtpLogin, requireOtpSessionOrRedirect, safeGoBack } from '../../utils/navigationHelper';
import { workerApiService } from '../../api/workerApiService';
import { apiClient } from '../../api/client';

type Props = NativeStackScreenProps<RootStackParamList, 'ServiceSelection'>;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const ServiceSelectionScreen: React.FC<Props> = ({ navigation, route }) => {
  const isOnboarding = route.params?.isOnboarding ?? false;
  const { services, worker, toggleServiceSelection, updateWorkerProfile, fetchWorkerProfile } = useApp();
  const [searchQuery, setSearchQuery] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const filteredServices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return services;
    return services.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (s.description || '').toLowerCase().includes(q)
    );
  }, [services, searchQuery]);

  const handleToggleCard = (serviceId: string) => {
    toggleServiceSelection(serviceId);
  };

  const handleContinue = async () => {
    if (isSaving) return;

    const validSelectedIds = worker.selectedServices.filter(
      (id) => UUID_REGEX.test(id) && services.some((s) => s.id === id)
    );

    if (validSelectedIds.length === 0) {
      Alert.alert('Selection Required', 'Please select at least one bookable service to receive jobs.');
      return;
    }

    const hasSession = apiClient.hasSignedSession() && Boolean(apiClient.getUserId());
    if (
      !requireOtpSessionOrRedirect(
        hasSession,
        navigation,
        'Please sign in with your mobile number and OTP to save your selected services.'
      )
    ) {
      return;
    }

    setIsSaving(true);
    try {
      // Save canonical serviceIds directly; backend deterministically maps each serviceId
      // to its canonical internal default sub-service while keeping dispatch skill matching intact.
      const updatedProfile = await workerApiService.updateWorkerServices(
        validSelectedIds,
        undefined,
        worker.workingPincodes
      );

      updateWorkerProfile({
        id: updatedProfile?.workerId || worker.id,
        selectedServices: Array.isArray(updatedProfile?.serviceIds)
          ? updatedProfile.serviceIds
          : validSelectedIds,
        subServiceIds: Array.isArray(updatedProfile?.subServiceIds)
          ? updatedProfile.subServiceIds
          : [],
      });

      await fetchWorkerProfile().catch(() => null);

      if (isOnboarding) {
        navigation.navigate('AvailabilitySetup', { isOnboarding: true });
      } else {
        safeGoBack(navigation, 'MainTabs', { screen: 'ProfileTab' });
      }
    } catch (err: any) {
      if (isAuthRequiredError(err)) {
        promptOtpLogin(
          navigation,
          'Sign In Required',
          err?.response?.data?.message || err?.message || 'Sign in with OTP to save selected services.'
        );
      } else {
        Alert.alert(
          'Could Not Save Services',
          err?.response?.data?.message || err?.message || 'Unable to sync selected services with the server. Please try again.'
        );
      }
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <CustomHeader
        title="Select Services"
        subtitle={
          isOnboarding
            ? 'Step 4 of 5 • Services You Perform'
            : 'Choose all services you are qualified for'
        }
        showBack
        onBack={() =>
          safeGoBack(
            navigation,
            isOnboarding ? 'DocumentUpload' : 'MainTabs',
            isOnboarding ? { isOnboarding: true } : { screen: 'ProfileTab' }
          )
        }
      />

      {isOnboarding ? (
        <View style={styles.progressBarContainer}>
          <View style={[styles.progressFill, { width: '80%' }]} />
        </View>
      ) : null}

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.headerNotice}>
          <Ionicons name="checkmark-done-circle-outline" size={20} color="#155EEF" />
          <Text style={styles.headerNoticeText}>
            Pick the exact services customers can book you for (e.g., Fan Installation, AC Servicing, Home Cleaning).
          </Text>
        </View>

        {/* Search Services */}
        <View style={styles.searchBox}>
          <Ionicons name="search-outline" size={18} color={colors.textSecondary} />
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Search services..."
            placeholderTextColor={colors.textMuted}
            style={styles.searchInput}
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity onPress={() => setSearchQuery('')}>
              <Ionicons name="close-circle" size={18} color={colors.textMuted} />
            </TouchableOpacity>
          )}
        </View>

        <View style={styles.counterRow}>
          <Text style={styles.counterLabel}>Available Bookable Services</Text>
          <View style={styles.counterBadge}>
            <Text style={styles.counterBadgeText}>
              {worker.selectedServices.length} Selected
            </Text>
          </View>
        </View>

        {services.length === 0 ? (
          <View style={styles.emptyState}>
            <ActivityIndicator size="small" color="#155EEF" />
            <Text style={styles.emptyText}>Loading active services catalog from server...</Text>
          </View>
        ) : filteredServices.length === 0 ? (
          <View style={styles.emptyState}>
            <Ionicons name="search-outline" size={28} color={colors.textMuted} />
            <Text style={styles.emptyText}>No services found matching "{searchQuery}".</Text>
          </View>
        ) : (
          <View style={styles.grid}>
            {filteredServices.map((service) => {
              const isSelected = worker.selectedServices.includes(service.id);

              return (
                <TouchableOpacity
                  key={service.id}
                  onPress={() => handleToggleCard(service.id)}
                  activeOpacity={0.8}
                  style={[styles.serviceCard, isSelected && styles.serviceCardSelected]}
                >
                  <View style={styles.topCardRow}>
                    {service.imageUrl ? (
                      <Image source={{ uri: service.imageUrl }} style={styles.serviceThumb} />
                    ) : (
                      <View style={[styles.iconCircle, isSelected && styles.iconCircleSelected]}>
                        <Ionicons
                          name={(service.icon as any) || 'construct-outline'}
                          size={20}
                          color={isSelected ? '#FFFFFF' : '#155EEF'}
                        />
                      </View>
                    )}

                    <View
                      style={[
                        styles.checkboxCircle,
                        isSelected && styles.checkboxCircleSelected,
                      ]}
                    >
                      {isSelected ? (
                        <Ionicons name="checkmark" size={13} color="#FFFFFF" />
                      ) : null}
                    </View>
                  </View>

                  <Text
                    style={[styles.serviceName, isSelected && styles.serviceNameSelected]}
                    numberOfLines={2}
                  >
                    {service.name}
                  </Text>
                  <Text style={styles.serviceDesc} numberOfLines={2}>
                    {service.description}
                  </Text>

                  <View style={styles.priceRow}>
                    <Text style={styles.priceText}>
                      {service.pricingType === 'STARTING_FROM' ? 'From ' : ''}₹{service.basePrice}
                    </Text>
                    <Text style={styles.durationText}>
                      {' • '}~{service.estimatedMinutes || 60}m
                    </Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        )}
      </ScrollView>

      <View style={styles.footer}>
        <PrimaryButton
          title={
            isSaving
              ? 'Saving Services...'
              : isOnboarding
                ? 'Continue to Availability'
                : 'Save Selected Services'
          }
          size="lg"
          fullWidth
          disabled={isSaving}
          onPress={handleContinue}
          iconRight={<Ionicons name="arrow-forward-outline" size={18} color="#FFFFFF" />}
        />
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  progressBarContainer: {
    height: 3,
    backgroundColor: colors.border,
    width: '100%',
  },
  progressFill: {
    height: '100%',
    backgroundColor: '#155EEF',
  },
  scrollContent: {
    padding: spacing.md,
    paddingBottom: spacing.xxl,
  },
  headerNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EFF4FF',
    padding: spacing.md,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: '#D1E0FF',
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  headerNoticeText: {
    flex: 1,
    fontSize: 12,
    color: '#101B35',
    lineHeight: 17,
    fontWeight: '500',
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: borderRadius.lg,
    paddingHorizontal: spacing.md,
    height: 46,
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: colors.textPrimary,
  },
  counterRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  counterLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  counterBadge: {
    backgroundColor: '#EFF4FF',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: borderRadius.full,
  },
  counterBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#155EEF',
  },
  emptyState: {
    paddingVertical: 48,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  emptyText: {
    ...typography.caption,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: spacing.sm,
  },
  serviceCard: {
    width: '48.5%',
    backgroundColor: '#FFFFFF',
    borderRadius: borderRadius.lg,
    padding: spacing.md,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    ...shadows.sm,
  },
  serviceCardSelected: {
    borderColor: '#155EEF',
    backgroundColor: '#EFF4FF',
  },
  topCardRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  serviceThumb: {
    width: 42,
    height: 42,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
  },
  iconCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#EFF4FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconCircleSelected: {
    backgroundColor: '#155EEF',
  },
  checkboxCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxCircleSelected: {
    borderColor: '#155EEF',
    backgroundColor: '#155EEF',
  },
  serviceName: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 4,
    minHeight: 36,
  },
  serviceNameSelected: {
    color: '#155EEF',
  },
  serviceDesc: {
    fontSize: 11,
    color: '#475569',
    lineHeight: 15,
    minHeight: 30,
  },
  priceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: spacing.xs,
  },
  priceText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#155EEF',
  },
  durationText: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '500',
  },
  footer: {
    padding: spacing.md,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
});

export default ServiceSelectionScreen;
