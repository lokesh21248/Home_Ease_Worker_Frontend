import React from 'react';
import { View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useAppNavigation } from '../src/navigation/useAppNavigation';
import { NavigationTrackingScreen } from '../src/screens/jobs/NavigationTrackingScreen';
import { useWorkerStore } from '../src/store/useWorkerStore';
import { useApp } from '../src/state/AppContext';
import { CustomHeader } from '../src/components/CustomHeader';
import { EmptyState } from '../src/components/EmptyState';

export default function NavigationTrackingRoute() {
  const params = useLocalSearchParams<{ bookingId?: string; jobId?: string }>();
  const navigation = useAppNavigation() as any;
  const { activeJob: appActiveJob, jobRequests, allScheduleSlots } = useApp();
  const storeActiveJob = useWorkerStore((s) => s.activeJob);

  const requestedId = params.bookingId || params.jobId;
  const matchesId = (j?: { bookingId?: string; id?: string; jobId?: string } | null) =>
    Boolean(j && requestedId && (j.bookingId === requestedId || j.id === requestedId || j.jobId === requestedId));

  const matchedSlot = requestedId
    ? (allScheduleSlots || []).find((s) => s.bookingId === requestedId)
    : undefined;

  const activeJob = requestedId
    ? (matchesId(appActiveJob) ? appActiveJob : null) ||
      (matchesId(storeActiveJob) ? storeActiveJob : null) ||
      jobRequests.find((j) => matchesId(j)) ||
      (matchedSlot
        ? ({
            id: matchedSlot.bookingId,
            bookingId: matchedSlot.bookingId,
            jobId: `#${matchedSlot.bookingId.slice(0, 8).toUpperCase()}`,
            serviceId: '',
            serviceName: matchedSlot.serviceName || 'Scheduled Service',
            category: 'Service',
            bookingType: 'SCHEDULED',
            status: 'accepted',
            customer: {
              id: '',
              name: matchedSlot.customerName || 'Customer',
              phone: matchedSlot.customerPhone || '',
              rating: 5,
            },
            location: {
              address: matchedSlot.address || 'Customer Location',
              city: '',
              latitude: 0,
              longitude: 0,
              distanceKm: 0,
            },
            scheduledDate: '',
            scheduledTime: '',
            scheduledAt: matchedSlot.scheduledAt,
            estimatedDuration: `${matchedSlot.confirmedDurationMinutes ?? matchedSlot.slotDurationMins ?? 60} mins`,
            price: matchedSlot.workerPayout ?? 0,
            commission: 0,
            netPayout: matchedSlot.workerPayout ?? 0,
            paymentMode: 'Cash on Delivery',
            timeline: {},
          } as any)
        : null)
    : appActiveJob || storeActiveJob || null;

  if (!activeJob) {
    return (
      <View style={{ flex: 1, backgroundColor: '#F4F7FC' }}>
        <CustomHeader
          title="Turn-by-Turn Navigation"
          showBack
          onBack={() => navigation.navigate('MainTabs', { screen: 'HomeTab' })}
        />
        <EmptyState
          icon="navigate-outline"
          title="No Active Job to Navigate"
          description="Accept a job request or view an active booking to launch GPS navigation."
          actionLabel="Go to Dashboard"
          onAction={() => navigation.navigate('MainTabs', { screen: 'HomeTab' })}
        />
      </View>
    );
  }

  return (
    <NavigationTrackingScreen
      route={{
        key: 'navigation-tracking',
        name: 'NavigationTracking',
        params: { job: activeJob },
      }}
      navigation={navigation}
    />
  );
}

