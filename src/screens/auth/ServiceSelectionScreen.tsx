import React, { useEffect, useMemo, useState } from 'react';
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
  RefreshControl,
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
  const {
    services,
    servicesLoading,
    servicesError,
    refreshServicesCatalog,
    worker,
    toggleServiceSelection,
    updateWorkerProfile,
    fetchWorkerProfile,
  } = useApp();
  const [searchQuery, setSearchQuery] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [requestingApproval, setRequestingApproval] = useState(false);

  useEffect(() => {
    if (services.length === 0 && !servicesLoading && !servicesError) {
      refreshServicesCatalog().catch(() => {});
    }
  }, [services.length, servicesLoading, servicesError, refreshServicesCatalog]);

  const filteredServices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return services;
    return services.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (s.description || '').toLowerCase().includes(q)
    );
  }, [services, searchQuery]);

  const handleToggleCard = (serviceId: string, approvalStatus?: string) => {
    if (approvalStatus === 'REJECTED') {
      Alert.alert(
        'Service Rejected',
        'Admin marked this service as rejected for your profile. Please contact operations support.'
      );
      return;
    }
    toggleServiceSelection(serviceId);
  };

  const handleRequestApproval = async () => {
    if (requestingApproval) return;
    const validSelectedIds = worker.selectedServices.filter(
      (id) => UUID_REGEX.test(id) && services.some((s) => s.id === id)
    );
    if (validSelectedIds.length === 0) {
      Alert.alert('Selection Required', 'Select at least one service to request admin approval.');
      return;
    }
    const hasSession = apiClient.hasSignedSession() && Boolean(apiClient.getUserId());
    if (
      !requireOtpSessionOrRedirect(
        hasSession,
        navigation,
        'Please sign in with your mobile number and OTP to request service approval.'
      )
    ) {
      return;
    }
    setRequestingApproval(true);
    try {
      await workerApiService.requestServiceApproval(validSelectedIds, 'Submitted from Worker App');
      await refreshServicesCatalog();
      Alert.alert('Approval Requested', 'Your selected services have been submitted for admin approval.');
    } catch (err: any) {
      Alert.alert('Request Failed', err?.message || 'Unable to submit approval request.');
    } finally {
      setRequestingApproval(false);
    }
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
        worker.workingPincodes?.length ? worker.workingPincodes : undefined
      );

      const savedServiceIds = Array.isArray(updatedProfile?.serviceIds)
        ? updatedProfile.serviceIds
        : [];
      const blockedSelections = validSelectedIds.filter((id) => !savedServiceIds.includes(id));

      updateWorkerProfile({
        id: updatedProfile?.workerId || worker.id,
        selectedServices: savedServiceIds.length > 0 ? savedServiceIds : validSelectedIds,
        subServiceIds: Array.isArray(updatedProfile?.subServiceIds)
          ? updatedProfile.subServiceIds
          : [],
      });

      await fetchWorkerProfile().catch(() => null);

      if (blockedSelections.length > 0 && savedServiceIds.length === 0) {
        Alert.alert(
          'Admin Approval Required',
          'Your selected services are currently pending or rejected for admin approval. Tap "Request Admin Approval for Selected" to submit them for review.',
          isOnboarding
            ? [
                {
                  text: 'Request & Continue',
                  onPress: async () => {
                    try {
                      await workerApiService.requestServiceApproval(blockedSelections, 'Onboarding request');
                      await refreshServicesCatalog().catch(() => {});
                    } catch {}
                    navigation.navigate('AvailabilitySetup', { isOnboarding: true });
                  },
                },
                { text: 'Stay Here', style: 'cancel' },
              ]
            : [{ text: 'OK' }]
        );
        return;
      }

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
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <CustomHeader
        title="Select Service Skills"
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
        <View style={styles.progressCard}>
          <View style={styles.progressHeader}><Text style={styles.progressLabel}>Step 4 of 5 · Select service skills</Text><Text style={styles.progressPercent}>80%</Text></View>
          <View style={styles.progressBarContainer}><View style={[styles.progressFill, { width: '80%' }]} /></View>
        </View>
      ) : null}

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={servicesLoading && services.length > 0}
            onRefresh={() => {
              refreshServicesCatalog().catch(() => {});
            }}
            colors={[colors.primary]}
            tintColor={colors.primary}
          />
        }
      >
        <View style={styles.headerNotice}>
          <Ionicons name="checkmark-done-circle-outline" size={20} color={colors.primary} />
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

        {servicesLoading && services.length === 0 ? (
          <View style={styles.emptyState}>
            <ActivityIndicator size="large" color={colors.primary} />
            <Text style={styles.stateTitle}>Loading services...</Text>
            <Text style={styles.emptyText}>Fetching live services configured by admin.</Text>
          </View>
        ) : servicesError && services.length === 0 ? (
          <View style={styles.emptyState}>
            <View style={styles.errorBadge}>
              <Ionicons name="cloud-offline-outline" size={28} color="#DC2626" />
            </View>
            <Text style={styles.stateTitle}>Unable to Load Services</Text>
            <Text style={styles.emptyText}>{servicesError}</Text>
            <TouchableOpacity
              style={styles.retryButton}
              onPress={() => refreshServicesCatalog().catch(() => {})}
              activeOpacity={0.85}
            >
              <Ionicons name="refresh-outline" size={16} color="#FFFFFF" />
              <Text style={styles.retryButtonText}>Retry</Text>
            </TouchableOpacity>
          </View>
        ) : services.length === 0 ? (
          <View style={styles.emptyState}>
            <Ionicons name="briefcase-outline" size={30} color={colors.primary} />
            <Text style={styles.stateTitle}>No Services Available</Text>
            <Text style={styles.emptyText}>No active bookable services were found on the server.</Text>
            <TouchableOpacity
              style={styles.retryButton}
              onPress={() => refreshServicesCatalog().catch(() => {})}
              activeOpacity={0.85}
            >
              <Ionicons name="refresh-outline" size={16} color="#FFFFFF" />
              <Text style={styles.retryButtonText}>Refresh</Text>
            </TouchableOpacity>
          </View>
        ) : filteredServices.length === 0 ? (
          <View style={styles.emptyState}>
            <Ionicons name="search-outline" size={28} color={colors.textMuted} />
            <Text style={styles.stateTitle}>No Matching Services</Text>
            <Text style={styles.emptyText}>No services found matching "{searchQuery}".</Text>
            <TouchableOpacity
              style={styles.clearSearchButton}
              onPress={() => setSearchQuery('')}
              activeOpacity={0.85}
            >
              <Text style={styles.clearSearchButtonText}>Clear Search</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.list}>
            {filteredServices.map((service) => {
              const isSelected = worker.selectedServices.includes(service.id);
              const approvalStatus = service.approvalStatus || worker.serviceEligibilityMap?.[service.id];
              const isRejected = approvalStatus === 'REJECTED';

              return (
                <TouchableOpacity
                  key={service.id}
                  onPress={() => handleToggleCard(service.id, approvalStatus)}
                  activeOpacity={0.82}
                  style={[styles.serviceRow, isSelected && styles.serviceRowSelected]}
                >
                  {service.imageUrl ? (
                    <Image source={{ uri: service.imageUrl }} style={styles.serviceThumb} />
                  ) : (
                    <View style={[styles.iconCircle, isSelected && styles.iconCircleSelected]}>
                      <Ionicons
                        name={(service.icon as any) || 'construct-outline'}
                        size={24}
                        color={isSelected ? '#FFFFFF' : colors.primary}
                      />
                    </View>
                  )}

                  <View style={styles.rowBody}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <Text
                        style={[styles.serviceName, isSelected && styles.serviceNameSelected]}
                        numberOfLines={2}
                      >
                        {service.name}
                      </Text>
                      {approvalStatus && (
                        <View
                          style={{
                            paddingHorizontal: 6,
                            paddingVertical: 2,
                            borderRadius: 4,
                            backgroundColor:
                              approvalStatus === 'APPROVED'
                                ? '#E4F7EF'
                                : approvalStatus === 'PENDING'
                                  ? '#FFFBEB'
                                  : '#FEF2F2',
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 10,
                              fontWeight: '700',
                              color:
                                approvalStatus === 'APPROVED'
                                  ? '#047857'
                                  : approvalStatus === 'PENDING'
                                    ? '#B45309'
                                    : '#B91C1C',
                            }}
                          >
                            {approvalStatus}
                          </Text>
                        </View>
                      )}
                    </View>
                    {service.description ? (
                      <Text style={styles.serviceDesc} numberOfLines={1}>
                        {service.description}
                      </Text>
                    ) : null}
                    <View style={styles.priceRow}>
                      <Text style={styles.priceText}>
                        {service.workerPayout != null
                          ? `Payout ₹${service.workerPayout}`
                          : `${service.pricingType === 'STARTING_FROM' ? 'From ' : ''}₹${service.basePrice}`}
                      </Text>
                      <Text style={styles.durationText}>
                        {' • '}~{service.minDurationMinutes || service.estimatedMinutes || 60} mins
                      </Text>
                    </View>
                  </View>

                  <View
                    style={[
                      styles.checkboxBox,
                      isSelected && styles.checkboxBoxSelected,
                      isRejected && { borderColor: '#EF4444', backgroundColor: '#FEE2E2' },
                    ]}
                  >
                    {isSelected ? (
                      <Ionicons name="checkmark" size={16} color="#FFFFFF" />
                    ) : null}
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        )}
      </ScrollView>

      <View style={[styles.footer, { gap: 8 }]}>
        <TouchableOpacity
          onPress={handleRequestApproval}
          disabled={requestingApproval || isSaving}
          style={{
            paddingVertical: 11,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: colors.primary,
            alignItems: 'center',
            backgroundColor: '#EAF0FA',
          }}
        >
          <Text style={{ fontSize: 13, fontWeight: '700', color: colors.primary }}>
            {requestingApproval ? 'Submitting Request...' : 'Request Admin Approval for Selected'}
          </Text>
        </TouchableOpacity>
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
  progressCard: { marginHorizontal: 16, marginTop: 12, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12 },
  progressHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 },
  progressLabel: { flex: 1, fontSize: 13, fontWeight: '700', color: colors.textPrimary },
  progressPercent: { fontSize: 13, fontWeight: '700', color: colors.primary },
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  progressBarContainer: {
    height: 7,
    borderRadius: 4,
    overflow: 'hidden',
    backgroundColor: colors.border,
    width: '100%',
  },
  progressFill: {
    height: '100%',
    backgroundColor: colors.primary,
  },
  scrollContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xxl,
  },
  headerNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EAF0FA',
    padding: spacing.md,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: '#CFDAED',
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  headerNoticeText: {
    flex: 1,
    fontSize: 12,
    color: '#111D2C',
    lineHeight: 17,
    fontWeight: '500',
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F4F7F8',
    borderWidth: 1,
    borderColor: '#DCE3E7',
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
    backgroundColor: '#EAF0FA',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: borderRadius.full,
  },
  counterBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primary,
  },
  emptyState: {
    paddingVertical: 40,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    backgroundColor: '#F4F7F8',
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    borderColor: '#DCE3E7',
  },
  errorBadge: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: '#FEE2E2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stateTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#111D2C',
    textAlign: 'center',
  },
  emptyText: {
    ...typography.caption,
    fontSize: 14,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
  },
  retryButton: {
    marginTop: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.primary,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: borderRadius.md,
  },
  retryButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  clearSearchButton: {
    marginTop: 4,
    backgroundColor: '#EAF0FA',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: borderRadius.md,
  },
  clearSearchButtonText: {
    color: colors.primary,
    fontSize: 13,
    fontWeight: '700',
  },
  list: {
    gap: spacing.sm,
  },
  serviceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 70,
    backgroundColor: '#FFFFFF',
    borderRadius: borderRadius.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.md,
    ...shadows.sm,
  },
  serviceRowSelected: {
    borderColor: colors.primary,
    backgroundColor: '#EAF0FA',
  },
  serviceThumb: {
    width: 50,
    height: 50,
    borderRadius: 12,
    backgroundColor: '#EFF3F5',
  },
  iconCircle: {
    width: 50,
    height: 50,
    borderRadius: 14,
    backgroundColor: '#EAF0FA',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconCircleSelected: {
    backgroundColor: colors.primary,
  },
  rowBody: {
    flex: 1,
    minWidth: 0,
  },
  checkboxBox: {
    width: 26,
    height: 26,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxBoxSelected: {
    borderColor: colors.primary,
    backgroundColor: colors.primary,
  },
  serviceName: {
    fontSize: 16,
    fontWeight: '700',
    color: '#111D2C',
    marginBottom: 2,
  },
  serviceNameSelected: {
    color: colors.primary,
  },
  serviceDesc: {
    fontSize: 13,
    color: '#475569',
    lineHeight: 18,
    marginBottom: 4,
  },
  priceRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  priceText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.primary,
  },
  durationText: {
    fontSize: 13,
    color: '#64748B',
    fontWeight: '500',
  },
  footer: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#DCE3E7',
  },
});

export default ServiceSelectionScreen;
