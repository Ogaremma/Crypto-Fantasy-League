'use client';

import { useEffect } from 'react';
import { markTourPending } from '@/components/onboarding-tour';

export function TourPendingMarker() {
  useEffect(() => {
    // Only mark pending if tour hasn't been completed before.
    if (!window.localStorage.getItem('cfl_tour_completed_v1')) {
      markTourPending();
    }
  }, []);
  return null;
}
