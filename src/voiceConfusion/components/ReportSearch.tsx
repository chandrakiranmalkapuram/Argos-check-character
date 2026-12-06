import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import type { VoiceConfusionReport } from '../types.ts';
import { VOICE_CONFUSION_REASONS } from '../types.ts';
import { searchCommunityReports, confirmReport, flagReport, isPersistenceConfigured } from '../service.ts';
import { subscribeToReportChanges } from '../reportUpdates.ts';
import { predictFromReportedPatterns } from '../../logic/voiceConfusion/reportedPatterns.ts';

interface ReportSearchProps {
  initialQuery?: string;
  onSelectLocation?: (loc: string) => void;
  /** Open the report form, optionally prefilled with the code the headset took and the real shelf. */
  onRequestSubmitNew?: (heardCode?: string, realCode?: string) => void;
  /** One-off message shown above the list, e.g. after submitting a report. */
  initialNotice?: string;
}

export const ReportSearch: React.FC<ReportSearchProps> = ({
  initialQuery = '',
  onSelectLocation,
  onRequestSubmitNew,
  initialNotice
}) => {
  const [searchTerm, setSearchTerm] = useState(initialQuery);
  const [reports, setReports] = useState<VoiceConfusionReport[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(10);
  const [totalPages, setTotalPages] = useState(1);
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [actionNotice, setActionNotice] = useState<string | null>(initialNotice ?? null);

  // Track reports confirmed or flagged in the current session
  const [confirmedIds, setConfirmedIds] = useState<Set<string>>(new Set());
  const [flaggedIds, setFlaggedIds] = useState<Set<string>>(new Set());

  const debounceTimerRef = useRef<any>(null);

  const fetchReports = useCallback(
    async (queryText: string, targetPage: number) => {
      setIsLoading(true);
      setHasError(false);
      setErrorMessage('');

      try {
        const result = await searchCommunityReports({
          query: queryText.trim(),
          page: targetPage,
          pageSize
        });

        if (result.error) {
          setHasError(true);
          setErrorMessage(result.error);
        } else {
          setReports(result.reports);
          setTotalCount(result.totalCount);
          setPage(result.page);
          setTotalPages(result.totalPages);
        }
      } catch (err: any) {
        setHasError(true);
        setErrorMessage(err?.message || 'Could not load community reference database.');
      } finally {
        setIsLoading(false);
      }
    },
    [pageSize]
  );

  useEffect(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    debounceTimerRef.current = setTimeout(() => {
      setPage(1);
      fetchReports(searchTerm, 1);
    }, 300);

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [searchTerm, fetchReports]);

  // Refresh the list whenever anyone adds, confirms or flags a report
  const liveRef = useRef({ searchTerm, page });
  useEffect(() => {
    liveRef.current = { searchTerm, page };
  }, [searchTerm, page]);
  useEffect(
    () => subscribeToReportChanges(() => fetchReports(liveRef.current.searchTerm, liveRef.current.page)),
    [fetchReports]
  );

  const handleClear = () => {
    setSearchTerm('');
  };

  const handlePageChange = (newPage: number) => {
    if (newPage >= 1 && newPage <= totalPages && newPage !== page) {
      fetchReports(searchTerm, newPage);
    }
  };

  const handleConfirm = async (reportId: string) => {
    try {
      const res = await confirmReport(reportId);
      if (res.success && res.newConfirmationsCount !== undefined) {
        setConfirmedIds(prev => new Set(prev).add(reportId));
        setReports(prev =>
          prev.map(r =>
            r.id === reportId
              ? {
                  ...r,
                  confirmations_count: res.newConfirmationsCount!,
                  status: res.newConfirmationsCount! >= 3 && r.status === 'community_submitted' ? 'confirmed' : r.status
                }
              : r
          )
        );
        setActionNotice(res.message || 'Observation confirmed (+1).');
        setTimeout(() => setActionNotice(null), 4000);
      } else if (res.error) {
        setActionNotice(res.error);
        setTimeout(() => setActionNotice(null), 4000);
      }
    } catch {
      setActionNotice('Failed to record confirmation.');
      setTimeout(() => setActionNotice(null), 3000);
    }
  };

  const handleFlag = async (reportId: string) => {
    if (!window.confirm('Flag this report as incorrect, abusive, or spam for review?')) {
      return;
    }

    try {
      const res = await flagReport(reportId, 'Reported by community user');
      if (res.success) {
        setFlaggedIds(prev => new Set(prev).add(reportId));
        if (res.isFlagged) {
          // Demote or remove from current list
          setReports(prev => prev.filter(r => r.id !== reportId));
          setTotalCount(prev => Math.max(0, prev - 1));
        }
        setActionNotice(res.message || 'Report flagged for review.');
        setTimeout(() => setActionNotice(null), 4000);
      } else if (res.error) {
        setActionNotice(res.error);
        setTimeout(() => setActionNotice(null), 4000);
      }
    } catch {
      setActionNotice('Failed to flag report.');
      setTimeout(() => setActionNotice(null), 3000);
    }
  };

  const getReasonLabel = (reasonKey: string) => {
    return VOICE_CONFUSION_REASONS.find(r => r.value === reasonKey)?.label || reasonKey;
  };

  const formatDate = (isoString: string) => {
    try {
      const d = new Date(isoString);
      return d.toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric'
      });
    } catch {
      return isoString;
    }
  };

  // Mix-ups predicted from reported patterns for a searched code, minus ones already in the list
  const predictions = useMemo(() => {
    const listed = new Set(
      reports.flatMap(r => [r.voiced_location || r.heard_location || '', r.found_location || r.actual_location || ''])
    );
    return predictFromReportedPatterns(searchTerm).filter(p => !listed.has(p.location));
  }, [searchTerm, reports]);

  const countLine = searchTerm
    ? `${totalCount} report${totalCount === 1 ? '' : 's'} for "${searchTerm}"`
    : `${totalCount} report${totalCount === 1 ? '' : 's'}`;

  return (
    <div className="vr-panel">
      {/* Search */}
      <div className="vr-search-row">
        <div className="vc-search-bar vr-search" role="search">
          <svg className="vc-search-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <input
            type="text"
            className="vc-search-input"
            placeholder="Search a location, e.g. 21GH"
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value.toUpperCase())}
            aria-label="Search reported mix-ups by location"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="characters"
            spellCheck={false}
          />
          {searchTerm && (
            <button type="button" className="vc-search-clear" onClick={handleClear} aria-label="Clear search text">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          )}
        </div>
        {isPersistenceConfigured() && (
          <span className="vc-live-pill" title="Updates automatically when anyone reports a mix-up">
            <span className="vc-live-dot" aria-hidden="true" />
            Live
          </span>
        )}
      </div>

      {!isPersistenceConfigured() && (
        <p className="vr-note vr-note--demo">
          <strong>Demonstration Mode (Local Sample Data)</strong>: showing sample reports only.
        </p>
      )}

      {actionNotice && (
        <p className="vr-note vr-note--info fade-in" role="status">
          {actionNotice}
        </p>
      )}

      {isLoading && reports.length === 0 && (
        <div className="vr-state" role="status">
          <div className="spinner" style={{ width: '24px', height: '24px' }} />
          <span>Loading reports…</span>
        </div>
      )}

      {!isLoading && hasError && (
        <div className="vr-state vr-state--error" role="alert">
          <strong>{errorMessage}</strong>
          <button type="button" className="vc-btn vc-btn-secondary" onClick={() => fetchReports(searchTerm, page)}>
            Retry
          </button>
        </div>
      )}

      {!isLoading && !hasError && reports.length === 0 && (
        <div className="vr-state">
          <strong>
            {searchTerm ? `No reported mix-ups for "${searchTerm}"` : 'No community reports recorded yet'}
          </strong>
          <span>Did the headset take the wrong code? Tell everyone.</span>
          {onRequestSubmitNew && (
            <button type="button" className="vc-btn vc-btn-primary" onClick={() => onRequestSubmitNew()}>
              Report a mix-up
            </button>
          )}
        </div>
      )}

      {!hasError && reports.length > 0 && (
        <>
          <p className="vr-count">{countLine}</p>

          <div className="vr-list" role="feed" aria-label="Reported voice mix-ups" aria-busy={isLoading}>
            {reports.map(report => {
              const voicedCode = report.voiced_location || report.heard_location || '';
              const foundCode = report.found_location || report.actual_location || '';
              const confirmations = report.confirmations_count || 1;
              const isConfirmed = report.status === 'confirmed' || confirmations >= 3;
              const isSeed = report.provenance === 'seed_observation';
              const isDemoSample = !isPersistenceConfigured() && (report.id.startsWith('local-') || report.id.startsWith('00000000-'));
              const hasUserConfirmed = confirmedIds.has(report.id);
              const hasUserFlagged = flaggedIds.has(report.id);
              const sourceLabel = isSeed
                ? 'Reference example'
                : isDemoSample
                  ? 'Demo sample'
                  : isConfirmed
                    ? `Confirmed by ${confirmations}`
                    : `Reported by ${confirmations}`;

              const code = (value: string) =>
                onSelectLocation ? (
                  <button
                    type="button"
                    className="vr-code vr-code--link"
                    onClick={() => onSelectLocation(value)}
                    title={`Open ${value} in the calculator`}
                  >
                    {value}
                  </button>
                ) : (
                  <span className="vr-code">{value}</span>
                );

              return (
                <article key={report.id} className="vr-report">
                  <div className="vr-pair">
                    <div className="vr-side">
                      <span className="vr-side-label">Said / heard</span>
                      {code(voicedCode)}
                    </div>
                    <svg className="vr-arrow" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
                      <line x1="5" y1="12" x2="19" y2="12" />
                      <polyline points="12 5 19 12 12 19" />
                    </svg>
                    <div className="vr-side">
                      <span className="vr-side-label">Really at</span>
                      {code(foundCode)}
                    </div>
                  </div>

                  <p className="vr-meta">
                    <span className={`vr-source ${isConfirmed && !isSeed ? 'vr-source--confirmed' : ''}`}>{sourceLabel}</span>
                    <span>{getReasonLabel(report.reason)}</span>
                    <span>{formatDate(report.created_at)}</span>
                  </p>

                  {!isSeed && report.details && (
                    <p className="vr-quote">
                      <span className="vr-quote-label">Reporter&apos;s note (free text, unverified):</span> <span>{report.details}</span>
                    </p>
                  )}

                  <div className="vr-actions">
                    <button
                      type="button"
                      className={`vc-btn vc-btn-secondary vr-seen ${hasUserConfirmed ? 'is-done' : ''}`}
                      disabled={hasUserConfirmed}
                      onClick={() => handleConfirm(report.id)}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                      <span>{hasUserConfirmed ? 'Thanks, counted' : 'I have seen this too'}</span>
                    </button>
                    <button
                      type="button"
                      className="vr-flag"
                      disabled={hasUserFlagged}
                      onClick={() => handleFlag(report.id)}
                      title="Flag a wrong or abusive report"
                    >
                      {hasUserFlagged ? 'Flagged' : 'Flag as wrong'}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>

          {totalPages > 1 && (
            <div className="vc-pagination">
              <button type="button" className="vc-btn vc-btn-secondary" disabled={page <= 1} onClick={() => handlePageChange(page - 1)}>
                Previous
              </button>
              <span>
                Page {page} of {totalPages}
              </span>
              <button type="button" className="vc-btn vc-btn-secondary" disabled={page >= totalPages} onClick={() => handlePageChange(page + 1)}>
                Next
              </button>
            </div>
          )}
        </>
      )}

      {!isLoading && predictions.length > 0 && (
        <section className="vr-predicted" aria-labelledby="vr-predicted-heading">
          <h3 id="vr-predicted-heading" className="vr-predicted-title">
            Predicted for {searchTerm} ({predictions.length})
          </h3>
          <p className="vr-predicted-lead">
            Not reported yet. The headset has made the same kind of mistake on another code. If you see one happen, report it.
          </p>
          <div className="vr-list">
            {predictions.map(pred => (
              <article key={pred.location} className="vr-report vr-report--predicted">
                <div className="vr-pair">
                  <div className="vr-side">
                    <span className="vr-side-label">Headset may take</span>
                    <span className="vr-code">{pred.heardCode}</span>
                  </div>
                  <svg className="vr-arrow" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
                    <line x1="5" y1="12" x2="19" y2="12" />
                    <polyline points="12 5 19 12 12 19" />
                  </svg>
                  <div className="vr-side">
                    <span className="vr-side-label">Real shelf</span>
                    <span className="vr-code">{pred.realCode}</span>
                  </div>
                </div>
                <p className="vr-meta">
                  <span className="vr-source vr-source--predicted">Predicted</span>
                  <span>{pred.pattern.description}, as in {pred.pattern.example}</span>
                  {pred.sameCheckChar && (
                    <span className="vr-same-check">Same check character ({pred.checkChar}): the headset won&apos;t catch it</span>
                  )}
                </p>
                {onRequestSubmitNew && (
                  <div className="vr-actions">
                    <button
                      type="button"
                      className="vc-btn vc-btn-secondary vr-seen"
                      onClick={() => onRequestSubmitNew(pred.heardCode, pred.realCode)}
                    >
                      Seen it? Report it
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
