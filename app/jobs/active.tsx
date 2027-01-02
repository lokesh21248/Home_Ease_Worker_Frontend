import React, { useEffect, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { useAppNavigation } from '../../src/navigation/useAppNavigation';
import { ActiveJobScreen } from '../../src/screens/jobs/ActiveJobScreen';
import { useWorkerStore } from '../../src/store/useWorkerStore';
import { useApp } from '../../src/state/AppContext';
import { workerApiService } from '../../src/api/workerApiService';
import { mapBackendBookingToJob } from '../../src/utils/bookingMapper';
import { Job } from '../../src/types';

export default function ActiveJobRoute() {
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
  const slotJob: Job | null = matchedSlot
    ? mapBackendBookingToJob({
        bookingId: matchedSlot.bookingId,
        serviceName: matchedSlot.serviceName,
        customerName: matchedSlot.customerName,
        customerPhone: matchedSlot.customerPhone,
        customerAddress: matchedSlot.address,
        scheduledAt: matchedSlot.scheduledAt,
        confirmedDurationMinutes: matchedSlot.confirmedDurationMinutes ?? matchedSlot.slotDurationMins ?? 60,
        totalAmount: matchedSlot.workerPayout ?? 0,
        workerPayout: matchedSlot.workerPayout,
        status: matchedSlot.status || 'CONFIRMED',
        bookingType: 'SCHEDULED',
      })
    : null;

  const inMemoryJob = requestedId
    ? (matchesId(appActiveJob) ? appActiveJob : null) ||
      (matchesId(storeActiveJob) ? storeActiveJob : null) ||
      jobRequests.find((j) => matchesId(j)) ||
      slotJob ||
      null
    : appActiveJob || storeActiveJob || (jobRequests.length > 0 ? jobRequests[0] : null);

  const [fetchedJob, setFetchedJob] = useState<Job | null>(null);

  useEffect(() => {
    if (requestedId && !inMemoryJob) {
      let mounted = true;
      workerApiService
        .getBookingDetails(requestedId)
        .then((res) => {
          if (mounted && res) setFetchedJob(mapBackendBookingToJob(res));
        })
        .catch(() => {});
      return () => {
        mounted = false;
      };
    }
  }, [requestedId, inMemoryJob]);

  const activeJob = inMemoryJob || fetchedJob;

  return (
    <ActiveJobScreen
      route={{
        key: 'active-job',
        name: 'ActiveJob',
        params: {
          job: activeJob || undefined,
          bookingId: params.bookingId || activeJob?.bookingId || activeJob?.id,
        },
      }}
      navigation={navigation}
    />
  );
}

