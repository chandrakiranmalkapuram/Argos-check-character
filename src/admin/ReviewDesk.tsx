import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { VoiceConfusionReport, VoiceConfusionStatus } from '../voiceConfusion/types.ts';
import { VOICE_CONFUSION_REASONS } from '../voiceConfusion/types.ts';
import {
  fetchModerationQueue,
  updateReportStatus,
  REVIEW_GROUPS,
  type ReviewCounts,
  type ReviewGroup
} from '../voiceConfusion/service.ts';
import { subscribeToReportChanges } from '../voiceConfusion/reportUpdates.ts';
import { saveEach } from './saveEach.ts';
import { ShelfPair } from './ShelfPair.tsx';

const GROUPS: { id: ReviewGroup; label: string; empty: string }[] = [
  { id: 'waiting', label: 'Waiting', empty: 'Nothing is waiting. New reports appear here as pickers send them.' },
  { id: 'flagged', label: 'Flagged', empty: 'No flagged reports. A report lands here when 3 people flag it as wrong.' },
  { id: 'published', label: 'Published', empty: 'Nothing is published yet. Approve a waiting report to publish it.' },
  { id: 'rejected', label: 'Rejected', empty: 'No rejected reports.' }
];

type Decision = 'approved' | 'rejected';

interface LastDecision {
  /** The reports as they were before, for undo. */
  reports: VoiceConfusionReport[];
  text: string;
}

const codesOf = (r: VoiceConfusionReport) => ({
  voiced: r.voiced_location || r.heard_location || '',
  found: r.found_location || r.actual_location || ''
});

const reasonLabel = (reason: string) => VOICE_CONFUSION_REASONS.find(r => r.value === reason)?.label ?? reason;

const formatDate = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

interface ReviewDeskProps {
  counts: ReviewCounts | null;
}

export const ReviewDesk: React.FC<ReviewDeskProps> = ({ counts }) => {
  const [group, setGroup] = useState<ReviewGroup>('waiting');
  // Remember which group the rows belong to, so switching never shows the old group's rows
  const [loaded, setLoaded] = useState<{ group: ReviewGroup; reports: VoiceConfusionReport[] } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(new Set());
  const [tickedIds, setTickedIds] = useState<ReadonlySet<string>>(new Set());
  const [lastDecision, setLastDecision] = useState<LastDecision | null>(null);
  const latestRequest = useRef(0);

  const load = useCallback(async () => {
    const request = ++latestRequest.current;
    try {
      const reports = await fetchModerationQueue(REVIEW_GROUPS[group]);
      if (request !== latestRequest.current) return;
      setLoaded({ group, reports });
      setLoadError(null);
    } catch (err) {
      if (request !== latestRequest.current) return;
      setLoadError(err instanceof Error ? err.message : 'Could not load the reports.');
    }
  }, [group]);

  useEffect(() => {
    void Promise.resolve().then(load);
    return subscribeToReportChanges(load);
  }, [load]);

  const reports = loaded?.group === group ? loaded.reports : null;

  const visible = useMemo(() => {
    const term = search.trim().toUpperCase();
    if (!reports || !term) return reports ?? [];
    return reports.filter(r => {
      const { voiced, found } = codesOf(r);
      return [voiced, found, r.details ?? ''].some(text => text.toUpperCase().includes(term));
    });
  }, [reports, search]);

  const isBusy = busyIds.size > 0;
  const canTick = group === 'waiting' && visible.length > 1;
  // Only rows on screen count, so a search can't hide a report that is about to be changed
  const ticked = canTick ? visible.filter(r => tickedIds.has(r.id)) : [];

  const tick = (id: string, isTicked: boolean) =>
    setTickedIds(prev => {
      const next = new Set(prev);
      if (isTicked) next.add(id);
      else next.delete(id);
      return next;
    });

  const removeRows = (removed: VoiceConfusionReport[]) => {
    const ids = new Set(removed.map(r => r.id));
    latestRequest.current++; // a load already under way may still contain these rows
    setLoaded(prev => prev && { ...prev, reports: prev.reports.filter(r => !ids.has(r.id)) });
    setTickedIds(prev => new Set([...prev].filter(id => !ids.has(id))));
  };

  const decide = async (chosen: VoiceConfusionReport[], decision: Decision) => {
    const before = chosen.map(report => ({ ...report })); // for undo
    setBusyIds(new Set(chosen.map(r => r.id)));
    setActionError(null);
    const { saved, failed, error } = await saveEach(before, report => {
      const clearFlags = decision === 'approved' && report.flag_count > 0;
      return updateReportStatus(report.id, decision, report.moderator_notes ?? undefined, clearFlags ? 0 : undefined);
    });
    setBusyIds(new Set());

    if (failed.length > 0) {
      const reason = error || 'The change was not saved. Try again.';
      setActionError(
        chosen.length === 1 ? reason : `${failed.length} of ${chosen.length} were not saved and are still in the list. ${reason}`
      );
    }
    if (saved.length === 0) return;

    let text: string;
    if (saved.length === 1) {
      const { voiced, found } = codesOf(saved[0]);
      const outcome = decision === 'approved' ? 'is published' : group === 'published' ? 'was taken down' : 'was rejected';
      text = `${voiced} → ${found} ${outcome}.`;
    } else {
      text = `${saved.length} reports ${decision === 'approved' ? 'are published' : 'were rejected'}.`;
    }
    setLastDecision({ reports: saved, text });
    removeRows(saved);
  };

  const undo = async () => {
    if (!lastDecision) return;
    const { reports: decided } = lastDecision;
    setBusyIds(new Set(decided.map(r => r.id)));
    setActionError(null);
    const { saved, failed, error } = await saveEach(decided, report =>
      updateReportStatus(
        report.id,
        report.status as VoiceConfusionStatus,
        report.moderator_notes ?? undefined,
        report.flag_count
      )
    );
    setBusyIds(new Set());
    if (failed.length > 0) {
      const reason = error || 'The change could not be undone. Try again.';
      setActionError(decided.length === 1 ? reason : `${failed.length} of ${decided.length} could not be undone. ${reason}`);
      // Undo now covers only what is left
      if (saved.length > 0) setLastDecision({ reports: failed, text: `${failed.length} still to undo.` });
    } else {
      setLastDecision(null);
    }
    if (saved.length > 0) void load();
  };

  const selectGroup = (next: ReviewGroup) => {
    setGroup(next);
    setSearch('');
    setTickedIds(new Set());
    setLoadError(null);
    setActionError(null);
  };

  const current = GROUPS.find(g => g.id === group)!;

  return (
    <section className="review-desk" aria-label="Reports">
      <div className="review-bar">
        <div className="review-groups" role="group" aria-label="Show reports">
          {GROUPS.map(g => (
            <button
              key={g.id}
              type="button"
              aria-pressed={group === g.id}
              className={`review-group ${group === g.id ? 'active' : ''}`}
              onClick={() => selectGroup(g.id)}
            >
              <span>{g.label}</span>
              <span className={`review-count ${g.id === 'waiting' && counts?.waiting ? 'review-count--due' : ''}`}>
                {counts ? counts[g.id] : '–'}
              </span>
            </button>
          ))}
        </div>
        <input
          type="search"
          className="vc-input review-search"
          placeholder="Find a code or note"
          aria-label="Find a code or note"
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
      </div>

      <div aria-live="polite">
        {lastDecision && (
          <div className="review-done">
            <span>{lastDecision.text}</span>
            <button type="button" className="admin-text-btn" onClick={undo} disabled={isBusy}>Undo</button>
          </div>
        )}
      </div>
      {actionError && <p className="admin-message admin-message--error" role="alert">{actionError}</p>}

      {loadError ? (
        <div className="review-empty" role="alert">
          <p>{loadError}</p>
          <button type="button" className="vc-btn vc-btn-secondary" onClick={() => void load()}>Try again</button>
        </div>
      ) : !reports ? (
        <div className="review-empty"><p>Loading reports…</p></div>
      ) : visible.length === 0 ? (
        <div className="review-empty">
          <p>{search.trim() ? `No ${current.label.toLowerCase()} report matches “${search.trim()}”.` : current.empty}</p>
        </div>
      ) : (
        <>
          {canTick && (
            <div className="review-several">
              <label className="review-tick">
                <input
                  type="checkbox"
                  checked={ticked.length === visible.length}
                  ref={box => {
                    if (box) box.indeterminate = ticked.length > 0 && ticked.length < visible.length;
                  }}
                  disabled={isBusy}
                  onChange={e => setTickedIds(new Set(e.target.checked ? visible.map(r => r.id) : []))}
                />
                Select all {visible.length}
              </label>
              {ticked.length > 0 && (
                <div className="review-several-actions">
                  <button type="button" className="vc-btn review-approve" disabled={isBusy} onClick={() => decide(ticked, 'approved')}>
                    {isBusy ? 'Saving…' : `Approve ${ticked.length}`}
                  </button>
                  <button type="button" className="vc-btn review-reject" disabled={isBusy} onClick={() => decide(ticked, 'rejected')}>
                    Reject {ticked.length}
                  </button>
                </div>
              )}
            </div>
          )}
          <ul className="review-list">
            {visible.map(report => {
              const { voiced, found } = codesOf(report);
              const name = `${voiced} to ${found}`;
              return (
                <li key={report.id} className={`review-row ${canTick ? 'review-row--tick' : ''}`}>
                  {canTick && (
                    <label className="review-tick">
                      <input
                        type="checkbox"
                        aria-label={`Select ${name}`}
                        checked={tickedIds.has(report.id)}
                        disabled={isBusy}
                        onChange={e => tick(report.id, e.target.checked)}
                      />
                    </label>
                  )}
                  <ShelfPair voiced={voiced} found={found} />

                  <div className="review-facts">
                    <p className="review-reason">{reasonLabel(report.reason)}</p>
                    {report.details && <p className="review-details">“{report.details}”</p>}
                    <p className="review-meta">
                      <span>{formatDate(report.created_at)}</span>
                      <span>{report.confirmations_count === 1 ? 'Reported once' : `Reported ${report.confirmations_count} times`}</span>
                      {report.flag_count > 0 && (
                        <span className="review-flags">
                          {report.flag_count === 1 ? 'Flagged once' : `Flagged ${report.flag_count} times`}
                        </span>
                      )}
                    </p>
                  </div>

                  <div className="review-actions">
                    {group !== 'published' && (
                      <button
                        type="button"
                        className="vc-btn review-approve"
                        disabled={isBusy}
                        aria-label={`Approve ${name}`}
                        onClick={() => decide([report], 'approved')}
                      >
                        Approve
                      </button>
                    )}
                    {group !== 'rejected' && (
                      <button
                        type="button"
                        className="vc-btn review-reject"
                        disabled={isBusy}
                        aria-label={`${group === 'published' ? 'Take down' : 'Reject'} ${name}`}
                        onClick={() => decide([report], 'rejected')}
                      >
                        {group === 'published' ? 'Take down' : 'Reject'}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
};
