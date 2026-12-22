import React, { useEffect, useRef, useState } from 'react';
import type { VoiceConfusionReason } from '../types.ts';
import { VOICE_CONFUSION_REASONS } from '../types.ts';
import { validateReportSubmission } from '../validation.ts';
import { normaliseLocationCode, detectAmbiguousCharacters } from '../normalizer.ts';
import { submitLocationCorrection, isPersistenceConfigured, REPORT_AWAITING_REVIEW_MESSAGE } from '../service.ts';
import { ReportPreviewModal } from './ReportPreviewModal.tsx';
import { reportCheckCharacter, sharedCheckCharacter } from '../reportCheckCharacter.ts';

interface ReportSubmissionFormProps {
  /** Called with the reported codes and the outcome message once the report is saved. */
  onSuccessSubmission?: (voicedLocation: string, foundLocation: string, message: string) => void;
  /** Prefills "voiced location" (e.g. 28X- from the calculator's "Found it?" link). */
  initialVoicedLocation?: string;
  initialFoundLocation?: string;
}

export const ReportSubmissionForm: React.FC<ReportSubmissionFormProps> = ({
  onSuccessSubmission,
  initialVoicedLocation = '',
  initialFoundLocation = ''
}) => {
  const [voicedLocation, setVoicedLocation] = useState(initialVoicedLocation.trim().toUpperCase());
  const [foundLocation, setFoundLocation] = useState(initialFoundLocation.trim().toUpperCase());
  const [reason, setReason] = useState<VoiceConfusionReason>('similar_sounding');
  const [details, setDetails] = useState('');

  // Form states
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [isDuplicateWarning, setIsDuplicateWarning] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [honeyTrap, setHoneyTrap] = useState('');
  const isConfigured = isPersistenceConfigured();

  // Ambiguity detection for character clarity (O vs 0, I vs 1)
  const voicedAmbiguity = detectAmbiguousCharacters(voicedLocation);
  const foundAmbiguity = detectAmbiguousCharacters(foundLocation);

  // Check characters, shown in each box. When both codes give the same one,
  // "Similar check-character result" is picked for the picker. If the codes
  // change so they no longer match, the earlier choice comes back, but only
  // if the form made that pick (a choice the picker made stays).
  const voicedCheck = reportCheckCharacter(voicedLocation);
  const foundCheck = reportCheckCharacter(foundLocation);
  const sharedCheck = sharedCheckCharacter(voicedLocation, foundLocation);
  const reasonBeforeAutoPick = useRef<VoiceConfusionReason | null>(null);

  useEffect(() => {
    if (sharedCheck) {
      setReason(current => {
        if (current === 'similar_check_character') return current;
        reasonBeforeAutoPick.current = current;
        return 'similar_check_character';
      });
    } else if (reasonBeforeAutoPick.current) {
      const previous = reasonBeforeAutoPick.current;
      reasonBeforeAutoPick.current = null;
      setReason(current => (current === 'similar_check_character' ? previous : current));
    }
  }, [sharedCheck]);

  const chooseReason = (value: VoiceConfusionReason) => {
    reasonBeforeAutoPick.current = null;
    setReason(value);
  };

  const handleOpenPreview = (e: React.FormEvent) => {
    e.preventDefault();
    setServerError(null);
    setIsDuplicateWarning(false);
    setSuccessMessage(null);

    // Anti-spam honeypot detection
    if (honeyTrap) {
      setServerError('Automated spam submission detected.');
      return;
    }

    if (!isConfigured) {
      setServerError('Permanent submission is unavailable: Supabase database connection is not configured. Submissions cannot be saved to the shared community database.');
      return;
    }

    const validation = validateReportSubmission({
      voiced_location: voicedLocation,
      found_location: foundLocation,
      reason,
      details
    });

    if (!validation.isValid) {
      setErrors(validation.errors as Record<string, string>);
      return;
    }

    setErrors({});
    setIsPreviewOpen(true);
  };

  const handleConfirmSubmit = async () => {
    setIsSubmitting(true);
    setServerError(null);
    setIsDuplicateWarning(false);

    if (!isConfigured) {
      setIsPreviewOpen(false);
      setIsSubmitting(false);
      setServerError('Permanent submission is unavailable: Supabase database connection is not configured. Submissions cannot be saved to the shared community database.');
      return;
    }

    try {
      const response = await submitLocationCorrection({
        voiced_location: normaliseLocationCode(voicedLocation),
        found_location: normaliseLocationCode(foundLocation),
        reason,
        details: details.trim() || undefined
      });

      if (!response.success) {
        setIsDuplicateWarning(Boolean(response.is_duplicate));
        setServerError(response.error || 'Failed to submit report.');
        setIsPreviewOpen(false);
        return;
      }

      // Success (whether new or duplicate corroboration)
      setIsPreviewOpen(false);
      setIsDuplicateWarning(Boolean(response.is_duplicate));
      const successText =
        response.message ||
        (response.is_duplicate
          ? 'Observation corroborated! Your report has confirmed this existing location mismatch (+1 confirmation).'
          : REPORT_AWAITING_REVIEW_MESSAGE);
      setSuccessMessage(successText);

      const savedVoiced = normaliseLocationCode(voicedLocation);
      const savedFound = normaliseLocationCode(foundLocation);

      // Reset form
      setVoicedLocation('');
      setFoundLocation('');
      setReason('similar_sounding');
      reasonBeforeAutoPick.current = null;
      setDetails('');
      setHoneyTrap('');
      setErrors({});

      if (onSuccessSubmission) {
        onSuccessSubmission(savedVoiced, savedFound, successText);
      }
    } catch (err: any) {
      setServerError(err?.message || 'An unexpected network error occurred.');
      setIsPreviewOpen(false);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="vr-panel vr-form">
      <div className="vr-form-head">
        <h2 className="vr-form-title">Report a mix-up</h2>
        <p className="vr-form-lead">
          The headset took the wrong code? Enter both codes. An admin checks your report, then anyone who searches either code will see it.
        </p>
      </div>

      {/* Database Persistence Offline Notice */}
      {!isConfigured && (
        <div
          className="vc-disclaimer fade-in"
          style={{
            marginBottom: '1.25rem',
            background: 'var(--amber-50, #fffbeb)',
            borderColor: 'var(--amber-400, #f59e0b)'
          }}
        >
          <svg
            className="vc-disclaimer-icon"
            style={{ color: 'var(--amber-600, #d97706)' }}
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
            <line x1="12" y1="9" x2="12" y2="13" />
            <line x1="12" y1="17" x2="12.01" y2="17" />
          </svg>
          <div style={{ fontSize: '0.8125rem', color: 'var(--amber-900, #78350f)', lineHeight: 1.45 }}>
            <strong>Permanent Database Storage Unavailable:</strong> Supabase database connection is not configured in this build.
            Permanent community submissions are disabled until production environment variables (<code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code>) are supplied.
          </div>
        </div>
      )}

      {/* Success Notification */}
      {successMessage && (
        <div
          className="vc-disclaimer fade-in"
          style={{
            background: 'var(--emerald-50)',
            borderColor: 'var(--emerald-500)',
            marginBottom: '1.25rem',
            padding: '1rem',
            display: 'flex',
            alignItems: 'flex-start',
            gap: '0.75rem'
          }}
        >
          <svg className="vc-disclaimer-icon" style={{ color: 'var(--emerald-600)', marginTop: '2px' }} width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <polyline points="20 6 9 17 4 12" />
          </svg>
          <div style={{ flex: 1 }}>
            <h4 style={{ margin: '0 0 0.25rem 0', color: 'var(--emerald-800)', fontSize: '0.9375rem' }}>
              {isDuplicateWarning ? 'Already reported' : 'Report sent'}
            </h4>
            <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--emerald-900)', lineHeight: 1.4 }}>
              {successMessage}
            </p>
          </div>
        </div>
      )}

      {/* Server or Duplicate Error Notification */}
      {serverError && (
        <div
          className="vc-disclaimer fade-in"
          style={{
            background: isDuplicateWarning ? 'var(--amber-50)' : 'var(--rose-50)',
            borderColor: isDuplicateWarning ? 'var(--amber-500)' : 'var(--rose-500)',
            marginBottom: '1.25rem'
          }}
        >
          <svg
            className="vc-disclaimer-icon"
            style={{ color: isDuplicateWarning ? 'var(--amber-600)' : 'var(--rose-600)' }}
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="8" x2="12" y2="12" />
            <line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
          <div>
            <strong style={{ color: isDuplicateWarning ? 'var(--amber-800)' : 'var(--rose-800)' }}>
              {isDuplicateWarning ? 'Duplicate Report Detected:' : 'Submission Error:'}
            </strong>{' '}
            {serverError}
          </div>
        </div>
      )}

      <form onSubmit={handleOpenPreview} noValidate>
        {/* Anti-spam honeypot */}
        <div style={{ position: 'absolute', left: '-9999px', opacity: 0, height: 0, overflow: 'hidden' }} aria-hidden="true">
          <label htmlFor="form-honeypot-field">Leave this empty</label>
          <input
            id="form-honeypot-field"
            type="text"
            name="system_check"
            tabIndex={-1}
            autoComplete="off"
            value={honeyTrap}
            onChange={e => setHoneyTrap(e.target.value)}
          />
        </div>

        {/* Dual Location Inputs: Voiced location & Found location */}
        <div className="vc-location-pair-inputs">
          {/* Voiced Location */}
          <div className="vc-form-group">
            <label htmlFor="voiced-location-input" className="vc-form-label">
              <span>Code the headset said or heard <span style={{ color: 'var(--rose-500)' }}>*</span></span>
            </label>
            <div className="vc-code-field">
              <input
                id="voiced-location-input"
                aria-describedby={voicedCheck ? 'voiced-location-check' : undefined}
                type="text"
                className={`vc-input vc-input-code ${voicedCheck ? 'has-check' : ''} ${errors.voiced_location ? 'has-error' : ''}`}
                placeholder="e.g. S2GH"
                value={voicedLocation}
                onChange={e => {
                  setVoicedLocation(e.target.value.toUpperCase());
                  if (errors.voiced_location) {
                    setErrors(prev => {
                      const next = { ...prev };
                      delete next.voiced_location;
                      return next;
                    });
                  }
                }}
                maxLength={10}
                required
              />
              {voicedCheck && (
                <span
                  id="voiced-location-check"
                  className={`vc-code-check ${sharedCheck ? 'is-same' : ''}`}
                >
                  <span className="vc-code-check-label">Check </span>{voicedCheck}
                </span>
              )}
            </div>
            {errors.voiced_location && (
              <div className="vc-error-msg">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="8" x2="12" y2="12" />
                  <line x1="12" y1="16" x2="12.01" y2="16" />
                </svg>
                <span>{errors.voiced_location}</span>
              </div>
            )}
            {(voicedAmbiguity.hasDigitZero || voicedAmbiguity.hasLetterO) && (
              <div className="vc-ambiguity-notice">
                <span>Note: Contains {voicedAmbiguity.hasDigitZero ? 'digit 0' : ''}{voicedAmbiguity.hasDigitZero && voicedAmbiguity.hasLetterO ? ' and ' : ''}{voicedAmbiguity.hasLetterO ? 'letter O' : ''} (preserved strictly).</span>
              </div>
            )}
          </div>

          {/* Found Location */}
          <div className="vc-form-group">
            <label htmlFor="found-location-input" className="vc-form-label">
              <span>The real shelf <span style={{ color: 'var(--rose-500)' }}>*</span></span>
            </label>
            <div className="vc-code-field">
              <input
                id="found-location-input"
                aria-describedby={foundCheck ? 'found-location-check' : undefined}
                type="text"
                className={`vc-input vc-input-code ${foundCheck ? 'has-check' : ''} ${errors.found_location ? 'has-error' : ''}`}
                placeholder="e.g. 21GH"
                value={foundLocation}
                onChange={e => {
                  setFoundLocation(e.target.value.toUpperCase());
                  if (errors.found_location) {
                    setErrors(prev => {
                      const next = { ...prev };
                      delete next.found_location;
                      return next;
                    });
                  }
                }}
                maxLength={10}
                required
              />
              {foundCheck && (
                <span
                  id="found-location-check"
                  className={`vc-code-check ${sharedCheck ? 'is-same' : ''}`}
                >
                  <span className="vc-code-check-label">Check </span>{foundCheck}
                </span>
              )}
            </div>
            {errors.found_location && (
              <div className="vc-error-msg">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="8" x2="12" y2="12" />
                  <line x1="12" y1="16" x2="12.01" y2="16" />
                </svg>
                <span>{errors.found_location}</span>
              </div>
            )}
            {(foundAmbiguity.hasDigitZero || foundAmbiguity.hasLetterO) && (
              <div className="vc-ambiguity-notice">
                <span>Note: Contains {foundAmbiguity.hasDigitZero ? 'digit 0' : ''}{foundAmbiguity.hasDigitZero && foundAmbiguity.hasLetterO ? ' and ' : ''}{foundAmbiguity.hasLetterO ? 'letter O' : ''} (preserved strictly).</span>
              </div>
            )}
          </div>
        </div>

        {sharedCheck && (
          <p className="vc-same-check-note" role="status">
            Both codes have check character <strong>{sharedCheck}</strong>, so the headset won&apos;t catch the mix-up.
            We picked &ldquo;Similar check-character result&rdquo; for you.
          </p>
        )}

        {/* General Form Error */}
        {errors.general && (
          <div className="vc-error-msg" style={{ marginBottom: '1rem', fontSize: '0.8125rem' }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
            <span>{errors.general}</span>
          </div>
        )}

        {/* Reason for Confusion */}
        <div className="vc-form-group">
          <label className="vc-form-label">
            <span>Why did it happen?</span>
          </label>
          <div className="vc-reason-grid" role="radiogroup" aria-label="Reason for confusion">
            {VOICE_CONFUSION_REASONS.map(item => (
              <label
                key={item.value}
                className={`vc-reason-option ${reason === item.value ? 'selected' : ''}`}
              >
                <div className="vc-reason-header">
                  <input
                    type="radio"
                    name="reason"
                    value={item.value}
                    checked={reason === item.value}
                    onChange={() => chooseReason(item.value)}
                    style={{ accentColor: 'var(--blue-600)' }}
                  />
                  <span>{item.label}</span>
                </div>
                <span className="vc-reason-desc">{item.description}</span>
              </label>
            ))}
          </div>
        </div>

        {/* Details (Optional) */}
        <div className="vc-form-group">
          <label htmlFor="details-textarea" className="vc-form-label">
            <span>Note (optional)</span>
          </label>
          <textarea
            id="details-textarea"
            className={`vc-textarea ${errors.details ? 'has-error' : ''}`}
            rows={3}
            placeholder="e.g. Said TWO ONE GOLF HOTEL, headset took SECURITY TWO GOLF HOTEL"
            value={details}
            onChange={e => setDetails(e.target.value)}
            maxLength={500}
          />
          {details.length > 400 && <div className="vc-char-counter">{details.length} / 500</div>}
          {errors.details && <div className="vc-error-msg">{errors.details}</div>}
        </div>

        {/* Submit Action */}
        <div className="vr-form-submit">
          <button type="submit" className="vc-btn vc-btn-primary">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
              <circle cx="8.5" cy="7" r="4" />
              <line x1="20" y1="8" x2="20" y2="14" />
              <line x1="23" y1="11" x2="17" y2="11" />
            </svg>
            <span>Report mix-up</span>
          </button>
        </div>
      </form>

      {/* Preview Confirmation Modal */}
      <ReportPreviewModal
        isOpen={isPreviewOpen}
        payload={{
          voiced_location: normaliseLocationCode(voicedLocation),
          found_location: normaliseLocationCode(foundLocation),
          heard_location: normaliseLocationCode(voicedLocation),
          actual_location: normaliseLocationCode(foundLocation),
          reason,
          details: details.trim() || undefined
        }}
        isSubmitting={isSubmitting}
        onConfirm={handleConfirmSubmit}
        onClose={() => setIsPreviewOpen(false)}
      />
    </div>
  );
};
