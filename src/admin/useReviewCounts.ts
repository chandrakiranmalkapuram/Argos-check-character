import { useEffect, useState } from 'react';
import { fetchReviewCounts, type ReviewCounts } from '../voiceConfusion/service.ts';
import { subscribeToReportChanges } from '../voiceConfusion/reportUpdates.ts';

/**
 * Live counts for the admin page and the header badge. Does nothing for
 * visitors, so ordinary use of the calculator makes no extra requests.
 */
export function useReviewCounts(enabled: boolean): ReviewCounts | null {
  const [counts, setCounts] = useState<ReviewCounts | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let ignore = false;
    const load = () => {
      fetchReviewCounts()
        .then(next => {
          if (!ignore) setCounts(next);
        })
        .catch(() => {
          // Keep the last known counts; the report list shows its own error
        });
    };
    load();
    const unsubscribe = subscribeToReportChanges(load);
    return () => {
      ignore = true;
      unsubscribe();
      setCounts(null);
    };
  }, [enabled]);

  return counts;
}
