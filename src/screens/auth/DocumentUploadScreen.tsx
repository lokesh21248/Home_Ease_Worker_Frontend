import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { RootStackParamList } from '../../navigation/types';
import { DocumentItem, VerificationStatus } from '../../types';
import { colors } from '../../theme/colors';
import { borderRadius, spacing } from '../../theme/spacing';
import { CustomHeader } from '../../components/CustomHeader';
import { PremiumCard } from '../../components/PremiumCard';
import { PrimaryButton } from '../../components/PrimaryButton';
import Input from '../../components/Input';
import { useApp } from '../../state/AppContext';
import { workerApiService } from '../../api/workerApiService';
import { apiClient } from '../../api/client';
import { isAuthRequiredError, promptOtpLogin, requireOtpSessionOrRedirect, safeGoBack } from '../../utils/navigationHelper';

const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

type Props = NativeStackScreenProps<RootStackParamList, 'DocumentUpload'>;

export const DocumentUploadScreen: React.FC<Props> = ({ navigation, route }) => {
  const isOnboarding = route.params?.isOnboarding ?? false;
  const { documents, uploadDocument, worker, updateWorkerProfile } = useApp();

  const [uploadingDocId, setUploadingDocId] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [panNumber, setPanNumber] = useState<string>(worker.panNumber || '');
  const [panError, setPanError] = useState<string>('');

  const getStatusBadge = (status: VerificationStatus) => {
    switch (status) {
      case 'approved':
        return { label: 'Verified', color: colors.primary, bg: colors.primaryLight };
      case 'pending':
        return { label: 'In Review', color: colors.textSecondary, bg: colors.background };
      case 'rejected':
        return { label: 'Re-upload Needed', color: colors.danger, bg: '#FEE2E2' };
      default:
        return { label: 'Pending Upload', color: colors.textSecondary, bg: colors.background };
    }
  };

  const [uploadError, setUploadError] = useState<string>('');

  const uploadSelectedFile = async (
    doc: DocumentItem,
    localOrRemoteUri: string,
    pickedFileName?: string,
    pickedMimeType?: string
  ) => {
    const hasSession = apiClient.hasSignedSession() && Boolean(apiClient.getUserId());
    if (
      !requireOtpSessionOrRedirect(
        hasSession,
        navigation,
        `Please sign in with your mobile number and OTP before uploading your ${doc.title}.`
      )
    ) {
      return;
    }

    setUploadError('');
    setUploadingDocId(doc.id);
    setUploadProgress(25);
    const workerId = worker.id || worker.userId || '';
    const fileName = pickedFileName || `${doc.type}_document.jpg`;

    try {
      setUploadProgress(55);
      let uploadedUrl = '';
      if (doc.type === 'pan') {
        const res = await workerApiService.uploadPanDocument(
          workerId,
          localOrRemoteUri,
          fileName,
          pickedMimeType
        );
        uploadedUrl = res.url;
        updateWorkerProfile({ panDocUrl: uploadedUrl });
      } else if (doc.type === 'aadhaar') {
        const res = await workerApiService.uploadAadhaarDocument(
          workerId,
          localOrRemoteUri,
          fileName,
          pickedMimeType
        );
        uploadedUrl = res.url;
        updateWorkerProfile({ aadhaarDocUrl: uploadedUrl });
      } else {
        const res = await workerApiService.uploadWorkerProfilePhoto(
          workerId,
          localOrRemoteUri,
          fileName,
          pickedMimeType
        );
        uploadedUrl = res.url;
        updateWorkerProfile({ photoUri: uploadedUrl });
      }
      if (!uploadedUrl || uploadedUrl.startsWith('file://mock')) {
        throw new Error('Server did not return a valid uploaded document URL.');
      }
      uploadDocument(doc.id, fileName, uploadedUrl);
      setUploadProgress(100);
    } catch (err: any) {
      if (isAuthRequiredError(err)) {
        promptOtpLogin(
          navigation,
          'OTP Session Required',
          'Your OTP session is missing or expired. Please sign in with OTP to upload KYC documents.'
        );
        return;
      }
      setUploadError(err?.message || `Failed to upload ${doc.title}. Please try again.`);
    } finally {
      setUploadingDocId(null);
    }
  };

  const launchPickerAndUpload = async (doc: DocumentItem, source: 'camera' | 'library') => {
    const hasSession = apiClient.hasSignedSession() && Boolean(apiClient.getUserId());
    if (
      !requireOtpSessionOrRedirect(
        hasSession,
        navigation,
        `Please sign in with your mobile number and OTP before uploading your ${doc.title}.`
      )
    ) {
      return;
    }
    let picker: any = null;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      picker = require('expo-image-picker');
    } catch {
      picker = null;
    }
    if (!picker) {
      setUploadError(`Image picker module is unavailable in this build. Please update the app to upload ${doc.title}.`);
      return;
    }
    try {
      const permission =
        source === 'camera'
          ? await picker.requestCameraPermissionsAsync?.()
          : await picker.requestMediaLibraryPermissionsAsync?.();
      if (permission && !permission.granted) {
        Alert.alert(
          'Permission Needed',
          `Allow ${source === 'camera' ? 'camera' : 'photo library'} access in settings to upload your ${doc.title}.`
        );
        return;
      }
      const result =
        source === 'camera'
          ? await picker.launchCameraAsync({ quality: 0.7, allowsEditing: false })
          : await picker.launchImageLibraryAsync({ quality: 0.7, allowsEditing: false });
      const asset = result && !result.canceled ? result.assets?.[0] : undefined;
      if (asset?.uri) {
        await uploadSelectedFile(
          doc,
          asset.uri,
          asset.fileName || undefined,
          asset.mimeType || undefined
        );
      }
    } catch (err: any) {
      setUploadError(err?.message || `Could not open ${source} to pick ${doc.title}.`);
    }
  };

  const handleDocumentUpload = async (doc: DocumentItem) => {
    setUploadError('');
    Alert.alert(`Upload ${doc.title}`, 'Select a clear photo or scan of your document:', [
      { text: 'Take Photo', onPress: () => launchPickerAndUpload(doc, 'camera') },
      { text: 'Choose from Gallery', onPress: () => launchPickerAndUpload(doc, 'library') },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const handleContinue = () => {
    const cleanPan = panNumber.trim().toUpperCase();
    if (!PAN_REGEX.test(cleanPan)) {
      setPanError('Please enter a valid 10-character PAN number (e.g. ABCDE1234F).');
      return;
    }

    const panDoc = documents.find((d) => d.type === 'pan');
    const aadhaarDoc = documents.find((d) => d.type === 'aadhaar');
    if (isOnboarding) {
      if (!worker.panDocUrl && !panDoc?.fileUri) {
        setUploadError('Please upload your PAN Card photo or scan to continue.');
        return;
      }
      if (!worker.aadhaarDocUrl && !aadhaarDoc?.fileUri) {
        setUploadError('Please upload your Aadhaar Card photo or scan to continue.');
        return;
      }
    }

    updateWorkerProfile({
      panNumber: cleanPan,
    });

    if (isOnboarding) {
      navigation.navigate('ServiceSelection', { isOnboarding: true });
    } else {
      safeGoBack(navigation, 'MainTabs', { screen: 'ProfileTab' });
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <CustomHeader
        title="KYC & Partner Setup"
        subtitle={isOnboarding ? 'Step 3 of 5 • KYC & Licenses' : 'Manage KYC & Credentials'}
        showBack
        onBack={() =>
          safeGoBack(
            navigation,
            isOnboarding ? 'ProfileSetup' : 'MainTabs',
            isOnboarding ? undefined : { screen: 'ProfileTab' }
          )
        }
      />

      {isOnboarding ? (
        <View style={styles.progressCard}>
          <View style={styles.progressHeader}><Text style={styles.progressLabel}>Step 3 of 5 · KYC & verification</Text><Text style={styles.progressPercent}>60%</Text></View>
          <View style={styles.progressBarContainer}><View style={[styles.progressFill, { width: '60%' }]} /></View>
        </View>
      ) : null}

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Verification Status Header Banner */}
        <View style={styles.infoBanner}>
          <View style={styles.infoIconWrapper}>
            <Ionicons name="shield-checkmark-outline" size={22} color={colors.primary} />
          </View>
          <View style={styles.infoTextWrapper}>
            <Text style={styles.infoBannerTitle}>Government KYC Verification</Text>
            <Text style={styles.infoBannerSub}>
              Upload your documents for review. Verification status is updated after approval.
            </Text>
          </View>
        </View>

        {/* Section Header */}
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Verification Documents</Text>
          <View style={styles.counterPill}>
            <Text style={styles.counterPillText}>
              {documents.filter((d) => d.status === 'approved').length}/{documents.length} Verified
            </Text>
          </View>
        </View>

        {documents.map((doc) => {
          const badge = getStatusBadge(doc.status);
          const isCurrentUploading = uploadingDocId === doc.id;

          return (
            <PremiumCard key={doc.id} style={styles.docCard}>
              <View style={styles.docHeader}>
                <View style={styles.docTitleGroup}>
                  <Text style={styles.docTitle}>
                    {doc.title}
                    {doc.required ? <Text style={styles.requiredStar}> *</Text> : null}
                  </Text>
                  <Text style={styles.docDesc}>{doc.description}</Text>
                </View>
                <View style={[styles.badgePill, { backgroundColor: badge.bg }]}>
                  <Text style={[styles.badgeText, { color: badge.color }]}>{badge.label}</Text>
                </View>
              </View>

              {/* Uploaded file preview strip */}
              {doc.fileName ? (
                <View style={styles.filePreviewRow}>
                  <Ionicons name="document-text-outline" size={16} color={colors.primary} />
                  <Text style={styles.fileNameText} numberOfLines={1}>
                    {doc.fileName}
                  </Text>
                  {doc.uploadedAt ? (
                    <Text style={styles.uploadedDate}>• {doc.uploadedAt}</Text>
                  ) : null}
                </View>
              ) : null}

              {/* PAN Number Input Field */}
              {doc.type === 'pan' ? (
                <View style={styles.panInputBox}>
                  <Input
                    label="10-Digit PAN Card Number"
                    required
                    placeholder="e.g. ABCDE1234F"
                    value={panNumber}
                    onChangeText={(text) => {
                      setPanNumber(text.toUpperCase());
                      if (panError) setPanError('');
                    }}
                    autoCapitalize="characters"
                    maxLength={10}
                    leftIcon={<Ionicons name="card-outline" size={18} color={colors.primary} />}
                    error={panError}
                    helperText="Permanent Account Number as per Income Tax records"
                  />
                </View>
              ) : null}

              {/* Upload progress bar */}
              {isCurrentUploading ? (
                <View style={styles.uploadProgressContainer}>
                  <View style={styles.progressTextRow}>
                    <Text style={styles.uploadingLabel}>Uploading & Encrypting...</Text>
                    <Text style={styles.uploadPercent}>{uploadProgress}%</Text>
                  </View>
                  <View style={styles.progressBarBg}>
                    <View style={[styles.progressBarActive, { width: `${uploadProgress}%` }]} />
                  </View>
                </View>
              ) : null}

              {uploadError ? (
                <Text style={{ fontSize: 12, color: colors.danger, marginTop: 8 }}>{uploadError}</Text>
              ) : null}

              {/* Action Buttons */}
              <View style={styles.docActionRow}>
                <TouchableOpacity
                  activeOpacity={0.7}
                  disabled={isCurrentUploading}
                  onPress={() => handleDocumentUpload(doc)}
                  style={[styles.uploadButton, isCurrentUploading && { opacity: 0.5 }]}
                >
                  <Ionicons
                    name={doc.status === 'approved' ? 'refresh-outline' : 'cloud-upload-outline'}
                    size={16}
                    color={colors.primary}
                  />
                  <Text style={styles.uploadButtonText}>
                    {doc.status === 'approved' ? 'Replace File' : 'Upload Document'}
                  </Text>
                </TouchableOpacity>

                {doc.status === 'approved' ? (
                  <View style={styles.verifiedCheck}>
                    <Ionicons name="checkmark-circle" size={16} color={colors.primary} />
                    <Text style={styles.verifiedText}>Compliance Cleared</Text>
                  </View>
                ) : null}
              </View>
            </PremiumCard>
          );
        })}
      </ScrollView>

      <View style={styles.footer}>
        <PrimaryButton
          title={isOnboarding ? 'Continue to Service Selection' : 'Done'}
          size="lg"
          fullWidth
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
  infoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primaryLight,
    borderRadius: borderRadius.md,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: spacing.md,
  },
  infoIconWrapper: {
    marginRight: spacing.sm,
  },
  infoTextWrapper: {
    flex: 1,
  },
  infoBannerTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primary,
  },
  infoBannerSub: {
    fontSize: 11,
    color: colors.textSecondary,
    marginTop: 2,
    lineHeight: 15,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  counterPill: {
    backgroundColor: colors.primaryLight,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: borderRadius.full,
  },
  counterPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primary,
  },
  docCard: {
    marginBottom: spacing.md,
  },
  docHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  docTitleGroup: {
    flex: 1,
    paddingRight: spacing.sm,
  },
  docTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  requiredStar: {
    color: colors.danger,
  },
  docDesc: {
    fontSize: 11,
    color: colors.textSecondary,
    marginTop: 2,
    lineHeight: 15,
  },
  badgePill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: borderRadius.full,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  filePreviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.background,
    padding: 8,
    borderRadius: borderRadius.md,
    marginTop: spacing.sm,
    gap: 6,
  },
  fileNameText: {
    fontSize: 12,
    color: colors.textPrimary,
    fontWeight: '600',
    flex: 1,
  },
  uploadedDate: {
    fontSize: 10,
    color: colors.textSecondary,
  },
  panInputBox: {
    marginTop: spacing.sm,
  },
  uploadProgressContainer: {
    marginTop: spacing.sm,
  },
  progressTextRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  uploadingLabel: {
    fontSize: 11,
    color: colors.primary,
  },
  uploadPercent: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primary,
  },
  progressBarBg: {
    height: 4,
    backgroundColor: colors.background,
    borderRadius: 2,
    overflow: 'hidden',
  },
  progressBarActive: {
    height: '100%',
    backgroundColor: colors.primary,
  },
  docActionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: spacing.md,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  uploadButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: borderRadius.md,
    backgroundColor: colors.primaryLight,
    gap: 6,
  },
  uploadButtonText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primary,
  },
  verifiedCheck: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  verifiedText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.primary,
  },
  footer: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
});

export default DocumentUploadScreen;
