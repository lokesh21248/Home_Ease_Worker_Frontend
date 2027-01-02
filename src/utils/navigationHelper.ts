import { Linking, Platform, Alert } from 'react-native';
import { router } from 'expo-router';

interface NavigationTarget {
  latitude: number;
  longitude: number;
  label?: string;
  address?: string;
}

/**
 * 1-Tap Cross-Platform Turn-by-Turn GPS Navigation Launcher
 * Opens Google Maps on Android and Apple Maps (or Google Maps) on iOS directly to customer coordinates.
 */
export const openTurnByTurnNavigation = async ({
  latitude,
  longitude,
  label = 'Customer Location',
  address,
}: NavigationTarget): Promise<void> => {
  if (!latitude || !longitude) {
    const cleanAddress = (address || '').trim();
    if (cleanAddress && cleanAddress !== 'Customer Location' && cleanAddress !== 'Service address') {
      const encodedAddress = encodeURIComponent(cleanAddress);
      const addressMapUrl = `https://www.google.com/maps/search/?api=1&query=${encodedAddress}`;
      try {
        await Linking.openURL(addressMapUrl);
        return;
      } catch {
        // fall through to alert
      }
    }
    Alert.alert('Location Missing', 'Customer GPS coordinates are unavailable for this booking.');
    return;
  }

  const encodedLabel = encodeURIComponent(label || address || 'Customer Job Location');

  // Android: Google Navigation intent launches driving mode directly
  const googleNavigationUrl = `google.navigation:q=${latitude},${longitude}&mode=d`;
  // iOS: Apple Maps turn-by-turn driving directions scheme
  const appleMapsUrl = `maps:0,0?q=${encodedLabel}&daddr=${latitude},${longitude}&dirflg=d`;
  // Cross-platform Universal Google Maps Web Direction fallback
  const googleWebFallbackUrl = `https://www.google.com/maps/dir/?api=1&destination=${latitude},${longitude}`;

  try {
    if (Platform.OS === 'ios') {
      const canOpenApple = await Linking.canOpenURL(appleMapsUrl);
      if (canOpenApple) {
        await Linking.openURL(appleMapsUrl);
        return;
      }
    } else if (Platform.OS === 'android') {
      const canOpenGoogle = await Linking.canOpenURL(googleNavigationUrl);
      if (canOpenGoogle) {
        await Linking.openURL(googleNavigationUrl);
        return;
      }
    }

    // Fallback if native URI scheme failed
    await Linking.openURL(googleWebFallbackUrl);
  } catch (error) {
    console.warn('[NavigationHelper] Failed opening native maps, trying browser fallback:', error);
    try {
      await Linking.openURL(googleWebFallbackUrl);
    } catch {
      Alert.alert(
        'Navigation Error',
        'Could not open navigation application. Please check your map app installation.'
      );
    }
  }
};

/**
 * Safely navigates backwards if history exists, or redirects to the Worker Dashboard
 * to prevent the unhandled 'GO_BACK' action crash in React Navigation.
 */
export const safeGoBack = (
  navigation?: any,
  fallbackRoute: string = 'MainTabs',
  fallbackParams: any = { screen: 'HomeTab' }
): void => {
  if (navigation && typeof navigation.canGoBack === 'function' && navigation.canGoBack()) {
    navigation.goBack();
  } else if (navigation && typeof navigation.navigate === 'function') {
    navigation.navigate(fallbackRoute, fallbackParams);
  } else if (navigation && typeof navigation.reset === 'function') {
    navigation.reset({
      index: 0,
      routes: [{ name: fallbackRoute, params: fallbackParams }],
    });
  } else if (router.canGoBack()) {
    router.back();
  } else {
    router.replace('/(tabs)');
  }
};

/**
 * Checks whether an error was caused by a missing, expired, or rejected OTP session.
 */
export const isAuthRequiredError = (err: any): boolean => {
  const status = err?.status ?? err?.statusCode ?? err?.response?.status;
  return err?.code === 'AUTH_REQUIRED' || status === 401 || status === 403;
};

/**
 * Prompts the user to verify via OTP and resets navigation to Login.
 */
export const promptOtpLogin = (
  navigation: any,
  title: string = 'OTP Verification Required',
  message: string = 'Please sign in with your mobile number and OTP to continue.'
): void => {
  Alert.alert(title, message, [
    {
      text: 'Sign In',
      onPress: () => {
        if (navigation && typeof navigation.reset === 'function') {
          navigation.reset({ index: 0, routes: [{ name: 'Login' }] });
        } else {
          router.replace('/login');
        }
      },
    },
    { text: 'Cancel', style: 'cancel' },
  ]);
};

/**
 * Ensures an active OTP session before executing onboarding mutations; otherwise redirects to Login.
 */
export const requireOtpSessionOrRedirect = (
  hasSession: boolean,
  navigation: any,
  message: string = 'Please sign in with your mobile number and OTP to continue.'
): boolean => {
  if (hasSession) return true;
  promptOtpLogin(navigation, 'OTP Verification Required', message);
  return false;
};
