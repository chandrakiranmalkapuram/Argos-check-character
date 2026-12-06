// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { VoiceConfusionPanel } from '../VoiceConfusionPanel.tsx';
import * as adapterModule from '../../voiceConfusion/evidenceAdapter.ts';
import { notifyReportsChanged } from '../../voiceConfusion/reportUpdates.ts';
import * as engineModule from '../../logic/voiceConfusion/engine.ts';
import type { VoiceConfusionReport } from '../../voiceConfusion/types.ts';
import { buildStoreCheckIndex } from '../../logic/voiceConfusion/checkIndex.ts';
import { buildTokenDistanceMatrix } from '../../logic/voiceConfusion/phonetics/tokenDistanceTable.ts';

// The first engine call builds the 86,520-code check index and token distance matrix.
// Under a parallel full-suite run that can exceed waitFor's 1s default, which made the first
// test in this file flaky. Build the caches once up front so every test measures UI, not warm-up.
beforeAll(() => {
  buildStoreCheckIndex();
  buildTokenDistanceMatrix('nato');
});

describe('Milestone 6: VoiceConfusionPanel Component', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const baseReport = (overrides?: Partial<VoiceConfusionReport>): VoiceConfusionReport => {
    const voiced = overrides?.voiced_location ?? '10AK';
    const found = overrides?.found_location ?? '10DD';
    return {
      id: 'rep-panel-01',
      user_id: null,
      voiced_location: voiced,
      found_location: found,
      voiced_location_norm: overrides?.voiced_location_norm ?? voiced,
      found_location_norm: overrides?.found_location_norm ?? found,
      reason: 'similar_sounding',
      status: 'approved',
      provenance: 'moderator_confirmed',
      confirmations_count: 3,
      flag_count: 0,
      created_at: '2026-11-01T12:00:00Z',
      updated_at: '2026-11-01T12:00:00Z',
      ...overrides
    };
  };

  describe('1. Input Debounce & Unsupported / Invalid Input State', () => {
    it('renders null when input is empty', () => {
      const { container } = render(<VoiceConfusionPanel currentLocation="" debounceMs={0} />);
      expect(container.firstChild).toBeNull();
    });

    it('renders engine unsupported message for > 4 character input (over-4-characters message)', async () => {
      render(<VoiceConfusionPanel currentLocation="10AKX" debounceMs={0} />);

      await waitFor(() => {
        expect(
          screen.getByText("Input has more than 4 characters; the calculator used the first four ('10AK'). Suggestions are only shown for exact 4-character codes.")
        ).toBeTruthy();
      });

      expect(screen.getByRole('alert')).toBeTruthy();
      expect(screen.getByText('Voice Confusion Risk Analysis')).toBeTruthy();
    });

    it('renders engine unsupported message for non-grammar input (???)', async () => {
      render(<VoiceConfusionPanel currentLocation="???" debounceMs={0} />);

      await waitFor(() => {
        expect(
          screen.getByText('Location format is not recognized as a supported Store stockroom location code.')
        ).toBeTruthy();
      });
    });
  });

  describe('2. Evidence Unavailable, Loading, and Truncated States', () => {
    it('displays "community evidence unavailable" (never "no reports") when evidence fetch fails or persistence is unconfigured', async () => {
      vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockResolvedValue({
        kind: 'unavailable',
        reason: 'database_not_configured',
        userMessage: 'community evidence unavailable'
      });

      render(<VoiceConfusionPanel currentLocation="10AK" debounceMs={0} />);

      await waitFor(() => {
        expect(screen.getByText('community evidence unavailable')).toBeTruthy();
      });

      // Must NEVER display "no reports"
      expect(screen.queryByText(/no reports/i)).toBeNull();

      // NATO phonetic results still display immediately
      expect(screen.getByText(/Acoustic sound-alikes sharing check character/i)).toBeTruthy();
      expect(screen.getAllByText('NOVEMBER').length).toBeGreaterThan(0);
    });

    it('displays "results may be incomplete" when database evidence is truncated', async () => {
      vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockResolvedValue({
        kind: 'available',
        reports: [baseReport()],
        isTruncated: true,
        isHighTrustTruncated: true,
        isUnverifiedTruncated: false
      });

      render(<VoiceConfusionPanel currentLocation="10AK" debounceMs={0} />);

      await waitFor(() => {
        expect(screen.getByText(/results may be incomplete: some approved reports may be missing/)).toBeTruthy();
      });
    });

    it('shows loading indicator while evidence fetch is in-flight, with phonetic sound-alikes visible immediately', async () => {
      let resolvePromise!: (val: adapterModule.EvidenceResult) => void;
      const fetchPromise = new Promise<adapterModule.EvidenceResult>(resolve => {
        resolvePromise = resolve;
      });
      vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockReturnValue(fetchPromise);

      render(<VoiceConfusionPanel currentLocation="10AK" debounceMs={0} />);

      // NATO phonetic results are immediately visible while fetch is in-flight
      await waitFor(() => {
        expect(screen.getByText('10DD')).toBeTruthy();
      });
      expect(screen.getByText(/Acoustic sound-alikes sharing check character/i)).toBeTruthy();

      // Loading badge is visible
      expect(screen.getByText(/Loading community evidence/i)).toBeTruthy();

      // Resolve the evidence fetch
      resolvePromise({
        kind: 'available',
        reports: [],
        isTruncated: false,
        isHighTrustTruncated: false,
        isUnverifiedTruncated: false
      });

      await waitFor(() => {
        expect(screen.queryByText(/Loading community evidence/i)).toBeNull();
      });
    });
  });

  describe('3. Invariant I2 Same-Check Gate: 10KA and 01AK Absence End-to-End', () => {
    it('ensures 10KA and 01AK NEVER appear in candidate sound-alikes for 10AK, and isolates 10KA in different-check disclosure', async () => {
      vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockResolvedValue({
        kind: 'available',
        reports: [
          baseReport({
            voiced_location: '10AK',
            found_location: '10KA',
            voiced_location_norm: '10AK',
            found_location_norm: '10KA',
            reason: 'similar_check_character',
            status: 'confirmed'
          })
        ],
        isTruncated: false,
        isHighTrustTruncated: false,
        isUnverifiedTruncated: false
      });

      render(<VoiceConfusionPanel currentLocation="10AK" debounceMs={0} />);

      await waitFor(() => {
        expect(screen.getByText('10DD')).toBeTruthy();
        expect(screen.queryByText(/Loading community evidence/i)).toBeNull();
      });

      // 1. Verify 10DD (check character NOVEMBER) is present as a close sound-alike
      expect(screen.getByText('10DD')).toBeTruthy();

      // 2. Verify 10KA and 01AK are NOT in close sound-alikes or possible matches
      const candidateCodeElements = screen.getAllByLabelText(/Candidate location/);
      const candidateCodes = candidateCodeElements.map(el => el.textContent?.trim());
      expect(candidateCodes).not.toContain('10KA');
      expect(candidateCodes).not.toContain('01AK');

      // 3. Verify 10KA appears ONLY in the isolated different-check section
      const diffSection = screen.getByText(/Reported confusions with a different check character/);
      expect(diffSection).toBeTruthy();
      expect(screen.getAllByText(/Check: BRAVO \(different check character\)/).length).toBeGreaterThan(0);
    });
  });

  describe('4. Section (a): Reported Pairs with Labels and Badges', () => {
    it('displays J7AZ with 07AZ in Reported pairs with reason label, status, and badges', async () => {
      vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockResolvedValue({
        kind: 'available',
        reports: [
          baseReport({
            voiced_location: 'J7AZ',
            found_location: '07AZ',
            voiced_location_norm: 'J7AZ',
            found_location_norm: '07AZ',
            reason: 'similar_sounding',
            status: 'approved',
            provenance: 'moderator_confirmed',
            confirmations_count: 4
          })
        ],
        isTruncated: false,
        isHighTrustTruncated: false,
        isUnverifiedTruncated: false
      });

      render(<VoiceConfusionPanel currentLocation="J7AZ" debounceMs={0} />);

      await waitFor(() => {
        expect(screen.getAllByText('Approved').length).toBeGreaterThan(0);
      });

      // Reported counterpart 07AZ in Section (a)
      expect(screen.getAllByLabelText('Reported location 07AZ').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Approved').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Similar sounding').length).toBeGreaterThan(0);
      expect(screen.getAllByText(/Check character: YANKEE \(same check character\)/).length).toBeGreaterThan(0);
      expect(screen.getAllByText(/possible code, not verified to exist in your store/).length).toBeGreaterThan(0);
    });

    it('asserts the exact rendered label in Section (a) for each of: seed, approved, confirmed, community_submitted, other reason', async () => {
      // 1. Seed observation (when no overriding evidence is returned)
      vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockResolvedValue({
        kind: 'available',
        reports: [],
        isTruncated: false,
        isHighTrustTruncated: false,
        isUnverifiedTruncated: false
      });

      const { unmount: unmount1 } = render(<VoiceConfusionPanel currentLocation="J7AZ" debounceMs={0} />);
      await waitFor(() => {
        expect(document.querySelector('.vc-section--reported-pairs')).toBeTruthy();
        expect(screen.queryByText(/Loading community evidence/i)).toBeNull();
      });
      const sec1 = document.querySelector('.vc-section--reported-pairs') as HTMLElement;
      const seedBadge = within(sec1).getByText('Reference example');
      expect(seedBadge).toBeTruthy();
      expect(seedBadge.className).toContain('vc-badge--evidence');
      unmount1();

      // 2. Approved report
      vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockResolvedValue({
        kind: 'available',
        reports: [
          baseReport({
            voiced_location: 'J7AZ',
            found_location: '07AZ',
            reason: 'similar_sounding',
            status: 'approved',
            provenance: 'community_submitted'
          })
        ],
        isTruncated: false,
        isHighTrustTruncated: false,
        isUnverifiedTruncated: false
      });

      const { unmount: unmount2 } = render(<VoiceConfusionPanel currentLocation="J7AZ" debounceMs={0} />);
      await waitFor(() => {
        const sec = document.querySelector('.vc-section--reported-pairs') as HTMLElement;
        expect(within(sec).queryByText('Approved')).toBeTruthy();
      });
      const sec2 = document.querySelector('.vc-section--reported-pairs') as HTMLElement;
      const approvedBadge = within(sec2).getByText('Approved');
      expect(approvedBadge.className).toContain('vc-badge--evidence');
      unmount2();

      // 3. Confirmed report
      vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockResolvedValue({
        kind: 'available',
        reports: [
          baseReport({
            voiced_location: 'J7AZ',
            found_location: '07AZ',
            reason: 'similar_sounding',
            status: 'confirmed',
            provenance: 'community_submitted'
          })
        ],
        isTruncated: false,
        isHighTrustTruncated: false,
        isUnverifiedTruncated: false
      });

      const { unmount: unmount3 } = render(<VoiceConfusionPanel currentLocation="J7AZ" debounceMs={0} />);
      await waitFor(() => {
        const sec = document.querySelector('.vc-section--reported-pairs') as HTMLElement;
        expect(within(sec).queryByText('Confirmed')).toBeTruthy();
      });
      const sec3 = document.querySelector('.vc-section--reported-pairs') as HTMLElement;
      const confirmedBadge = within(sec3).getByText('Confirmed');
      expect(confirmedBadge.className).toContain('vc-badge--evidence');
      unmount3();

      // 4. Community submitted (unverified)
      vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockResolvedValue({
        kind: 'available',
        reports: [
          baseReport({
            voiced_location: 'J7AZ',
            found_location: '07AZ',
            reason: 'similar_sounding',
            status: 'community_submitted',
            provenance: 'community_submitted',
            confirmations_count: 2
          })
        ],
        isTruncated: false,
        isHighTrustTruncated: false,
        isUnverifiedTruncated: false
      });

      const { unmount: unmount4 } = render(<VoiceConfusionPanel currentLocation="J7AZ" debounceMs={0} />);
      await waitFor(() => {
        const sec = document.querySelector('.vc-section--reported-pairs') as HTMLElement;
        expect(within(sec).queryByText('Reported, unverified')).toBeTruthy();
      });
      const sec4 = document.querySelector('.vc-section--reported-pairs') as HTMLElement;
      const unverifiedBadge = within(sec4).getByText('Reported, unverified');
      expect(unverifiedBadge.className).toContain('vc-badge--evidence');
      unmount4();

      // 5. 'other' reason (or similar_check_character)
      vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockResolvedValue({
        kind: 'available',
        reports: [
          baseReport({
            voiced_location: 'J7AZ',
            found_location: '07AZ',
            reason: 'other',
            status: 'approved',
            provenance: 'community_submitted'
          })
        ],
        isTruncated: false,
        isHighTrustTruncated: false,
        isUnverifiedTruncated: false
      });

      const { unmount: unmount5 } = render(<VoiceConfusionPanel currentLocation="J7AZ" debounceMs={0} />);
      await waitFor(() => {
        const sec = document.querySelector('.vc-section--reported-pairs') as HTMLElement;
        expect(within(sec).queryByText('Reported (layout / check-character), does not affect ranking')).toBeTruthy();
      });
      const sec5 = document.querySelector('.vc-section--reported-pairs') as HTMLElement;
      const otherBadge = within(sec5).getByText('Reported (layout / check-character), does not affect ranking');
      expect(otherBadge.className).toContain('vc-badge--evidence');
      unmount5();
    });

    it('enforces Decision D14: suppresses details for seed observations, and renders 200-char truncated plain text for other reports inside collapsed disclosure', async () => {
      vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockResolvedValue({
        kind: 'available',
        reports: [
          // 1. Seed observation with details containing whole-number words ("twenty", "eighty-one")
          baseReport({
            id: 'rep-seed-details',
            voiced_location: '08MN',
            found_location: '20AN',
            provenance: 'seed_observation',
            status: 'approved',
            details: 'Spoken "zero-eight" acoustically confused with "twenty" over radio.'
          }),
          // 2. Community report with user free text
          baseReport({
            id: 'rep-community-details',
            voiced_location: '10AK',
            found_location: '10DD',
            provenance: 'moderator_confirmed',
            status: 'approved',
            details: 'High background noise in aisle near refrigeration unit caused acoustic misrecognition. ' + 'X'.repeat(250)
          })
        ],
        isTruncated: false,
        isHighTrustTruncated: false,
        isUnverifiedTruncated: false
      });

      // Render 10AK (community report with free text)
      render(<VoiceConfusionPanel currentLocation="10AK" debounceMs={0} />);

      await waitFor(() => {
        expect(screen.getByText("Reporter's note (free text, unverified)")).toBeTruthy();
      });

      // Labelled disclosure exists
      const noteSummary = screen.getByText("Reporter's note (free text, unverified)");
      expect(noteSummary).toBeTruthy();

      // Free text is truncated to 200 chars max
      const noteText = screen.getByText(/High background noise in aisle near refrigeration unit/);
      expect(noteText.textContent?.length).toBeLessThanOrEqual(200);

      cleanup();

      // Render 08MN (seed observation)
      render(<VoiceConfusionPanel currentLocation="08MN" debounceMs={0} />);

      await waitFor(() => {
        expect(screen.getByText('20AN')).toBeTruthy();
        expect(screen.queryByText(/Loading community evidence/i)).toBeNull();
      });

      // Seed observation details must NOT be rendered anywhere
      expect(screen.queryByText(/acoustically confused with "twenty"/)).toBeNull();
      expect(screen.queryByText("Reporter's note (free text, unverified)")).toBeNull();
    });
  });

  describe('5. Row Rendering: Token-by-Token Alignment, Verbal Relations, No Fake Scores', () => {
    it('renders token-by-token alignment with differing tokens highlighted and verbal "close" / "far" relations', async () => {
      vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockResolvedValue({
        kind: 'available',
        reports: [],
        isTruncated: false,
        isHighTrustTruncated: false,
        isUnverifiedTruncated: false
      });

      render(<VoiceConfusionPanel currentLocation="10AK" debounceMs={0} />);

      await waitFor(() => {
        expect(screen.getByText('10DD')).toBeTruthy();
      });

      // Check character arithmetic fact
      expect(screen.getAllByText(/Check character: NOVEMBER \(same check character\)/).length).toBeGreaterThan(0);

      // Existence badge
      expect(screen.getAllByText('possible code, not verified to exist in your store').length).toBeGreaterThan(0);

      // Alignment table rows: Searched, Candidate, Relation
      expect(screen.getAllByRole('rowheader', { name: 'Searched:' }).length).toBeGreaterThan(0);
      expect(screen.getAllByRole('rowheader', { name: 'Candidate:' }).length).toBeGreaterThan(0);
      expect(screen.getAllByRole('rowheader', { name: 'Relation:' }).length).toBeGreaterThan(0);

      // Verbal relations: identical and close (ALPHA vs DELTA and KILO vs DELTA are <= 0.55)
      expect(screen.getAllByText('identical').length).toBeGreaterThan(0);
      expect(screen.getAllByText('close').length).toBeGreaterThan(0);

      // Model details disclosure exists with exact required label
      const modelDetailsSummaries = screen.getAllByText('Model details (model assessment, not a probability)');
      expect(modelDetailsSummaries.length).toBeGreaterThan(0);
    });

    it('strictly avoids whole-number words across all application-generated text (Invariant I6 digit-by-digit)', async () => {
      vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockResolvedValue({
        kind: 'available',
        reports: [],
        isTruncated: false,
        isHighTrustTruncated: false,
        isUnverifiedTruncated: false
      });

      render(<VoiceConfusionPanel currentLocation="10AK" debounceMs={0} />);

      await waitFor(() => {
        expect(screen.getByText('10DD')).toBeTruthy();
      });

      const panel = screen.getByRole('region', { name: /Voice Confusion Risk Analysis/i });
      const text = panel.textContent || '';

      // Spoken words must be digit-by-digit: 'ONE' 'ZERO' (never whole-number aisle word 'TEN')
      expect(text).toContain('ONE');
      expect(text).toContain('ZERO');
      expect(text).not.toContain('TEN ALPHA KILO');
      expect(text).not.toContain('AISLE TEN');

      // Comprehensive list of whole-number words must not appear in application text
      const wholeNumbers = [
        'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen',
        'seventeen', 'eighteen', 'nineteen', 'twenty', 'thirty', 'forty',
        'fifty', 'sixty', 'seventy', 'eighty', 'ninety', 'hundred', 'ten'
      ];
      for (const num of wholeNumbers) {
        const regex = new RegExp(`\\b${num}\\b`, 'i');
        expect(text).not.toMatch(regex);
      }
    });
  });

  describe('6. Empty Tier 1+2 & Special Facility Notice', () => {
    it('displays empty Tier 1+2 notice when no close sound-alikes exist', async () => {
      // 99ZZ has no close sound-alikes in Tiers 1-2
      vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockResolvedValue({
        kind: 'available',
        reports: [],
        isTruncated: false,
        isHighTrustTruncated: false,
        isUnverifiedTruncated: false
      });

      render(<VoiceConfusionPanel currentLocation="99ZZ" debounceMs={0} />);

      await waitFor(() => {
        expect(
          screen.getByText('No same-check-character code is phonetically close enough under the current model. This does not mean none exists.')
        ).toBeTruthy();
      });
    });

    it('displays distinct special facility notice for Cash Office or Collection Point inputs', async () => {
      vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockResolvedValue({
        kind: 'available',
        reports: [],
        isTruncated: false,
        isHighTrustTruncated: false,
        isUnverifiedTruncated: false
      });

      render(<VoiceConfusionPanel currentLocation="CA01" debounceMs={0} />);

      await waitFor(() => {
        expect(
          screen.getByText(/Special facility codes \(Cash Office \/ Collection Point\) use 3 spoken words/)
        ).toBeTruthy();
      });
    });
  });

  describe('7. Arithmetic Pool: Lazy Computation, Pagination, and Text Filter', () => {
    it('performs arithmetic pool lazy computation: engine is not asked for the pool until the disclosure opens', async () => {
      vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockResolvedValue({
        kind: 'available',
        reports: [],
        isTruncated: false,
        isHighTrustTruncated: false,
        isUnverifiedTruncated: false
      });

      const suggestSpy = vi.spyOn(engineModule, 'suggestConfusions');

      render(<VoiceConfusionPanel currentLocation="21EZ" debounceMs={0} />);

      await waitFor(() => {
        expect(screen.getByText('Close sound-alikes')).toBeTruthy();
      });

      // Initial engine call has includeArithmeticCollisions: false
      expect(suggestSpy).toHaveBeenCalledWith('21EZ', expect.objectContaining({ includeArithmeticCollisions: false }));
      expect(suggestSpy).not.toHaveBeenCalledWith('21EZ', expect.objectContaining({ includeArithmeticCollisions: true }));

      // Open the disclosure
      const poolSummary = screen.getByText('Remaining same-check codes (arithmetic pool)');
      const poolDetails = poolSummary.closest('details')!;
      poolDetails.open = true;
      fireEvent(poolDetails, new Event('toggle'));

      // Now the engine is invoked for the arithmetic pool
      expect(suggestSpy).toHaveBeenCalledWith('21EZ', expect.objectContaining({ includeArithmeticCollisions: true }));
    });

    it('paginates arithmetic pool at 50 codes per page with next and previous controls', async () => {
      vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockResolvedValue({
        kind: 'available',
        reports: [],
        isTruncated: false,
        isHighTrustTruncated: false,
        isUnverifiedTruncated: false
      });

      render(<VoiceConfusionPanel currentLocation="21EZ" debounceMs={0} />);

      await waitFor(() => {
        expect(screen.getByText('Close sound-alikes')).toBeTruthy();
      });

      // Open disclosure
      const poolSummary = screen.getByText('Remaining same-check codes (arithmetic pool)');
      const poolDetails = poolSummary.closest('details')!;
      poolDetails.open = true;
      fireEvent(poolDetails, new Event('toggle'));

      // Verify Page 1
      expect(screen.getByText(/Showing 1–50 of \d+ codes/)).toBeTruthy();
      expect(screen.getByText(/Page 1 of \d+/)).toBeTruthy();

      // Click Next
      const nextBtn = screen.getByRole('button', { name: /Next page/i });
      fireEvent.click(nextBtn);

      // Verify Page 2
      expect(screen.getByText(/Showing 51–100 of \d+ codes/)).toBeTruthy();
      expect(screen.getByText(/Page 2 of \d+/)).toBeTruthy();

      // Click Previous
      const prevBtn = screen.getByRole('button', { name: /Previous page/i });
      fireEvent.click(prevBtn);

      // Verify return to Page 1
      expect(screen.getByText(/Showing 1–50 of \d+ codes/)).toBeTruthy();
      expect(screen.getByText(/Page 1 of \d+/)).toBeTruthy();
    });

    it('filters arithmetic pool by text and provides a clear button', async () => {
      vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockResolvedValue({
        kind: 'available',
        reports: [],
        isTruncated: false,
        isHighTrustTruncated: false,
        isUnverifiedTruncated: false
      });

      render(<VoiceConfusionPanel currentLocation="21EZ" debounceMs={0} />);

      await waitFor(() => {
        expect(screen.getByText('Close sound-alikes')).toBeTruthy();
      });

      // Open disclosure
      const poolSummary = screen.getByText('Remaining same-check codes (arithmetic pool)');
      const poolDetails = poolSummary.closest('details')!;
      poolDetails.open = true;
      fireEvent(poolDetails, new Event('toggle'));

      // Type filter for '11BZ'
      const filterInput = screen.getByLabelText('Filter same-check codes');
      fireEvent.change(filterInput, { target: { value: '11BZ' } });

      // Only 11BZ matched
      expect(screen.getByText(/Showing 1–1 of 1 codes/)).toBeTruthy();
      expect(screen.getByText('11BZ')).toBeTruthy();

      // Click Clear button
      const clearBtn = screen.getByRole('button', { name: /Clear filter/i });
      fireEvent.click(clearBtn);

      // Filter cleared
      expect(screen.getByText(/Showing 1–50 of \d+ codes/)).toBeTruthy();
    });
  });

  describe('8. Disclosures Element Types and Native Pattern', () => {
    it('disclosures use native details and summary elements (real keyboard and screen-reader behaviour needs a manual check)', async () => {
      vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockResolvedValue({
        kind: 'available',
        reports: [],
        isTruncated: false,
        isHighTrustTruncated: false,
        isUnverifiedTruncated: false
      });

      render(<VoiceConfusionPanel currentLocation="21EZ" debounceMs={0} />);

      await waitFor(() => {
        expect(screen.getByText('Close sound-alikes')).toBeTruthy();
      });

      const poolSummaryText = screen.getByText('Remaining same-check codes (arithmetic pool)');
      const poolSummary = poolSummaryText.closest('summary')!;
      const poolDetails = poolSummaryText.closest('details')!;

      // Assert element types: native <details> and <summary> disclosure elements
      expect(poolSummary.tagName.toLowerCase()).toBe('summary');
      expect(poolDetails.tagName.toLowerCase()).toBe('details');
      expect(poolDetails.open).toBe(false);

      // In jsdom, dispatch toggle via the details element open property/event
      // (Real keyboard and screen-reader behaviour needs a manual check in a real browser)
      poolDetails.open = true;
      fireEvent(poolDetails, new Event('toggle'));
      expect(poolDetails.open).toBe(true);
      expect(screen.getByPlaceholderText(/Filter same-check codes/i)).toBeTruthy();

      // Dispatch toggle closed
      poolDetails.open = false;
      fireEvent(poolDetails, new Event('toggle'));
      expect(poolDetails.open).toBe(false);
    });

    it('shows Tier 3 collapsed count in Possible sound-alikes disclosure summary', async () => {
      vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockResolvedValue({
        kind: 'available',
        reports: [],
        isTruncated: false,
        isHighTrustTruncated: false,
        isUnverifiedTruncated: false
      });

      render(<VoiceConfusionPanel currentLocation="10AK" debounceMs={0} />);

      await waitFor(() => {
        expect(screen.getByText('Close sound-alikes')).toBeTruthy();
      });

      // Summary displays count of possible sound-alikes
      expect(screen.getByText(/Possible sound-alikes \(\d+\)/)).toBeTruthy();
    });
  });

  describe('9. Different-Check Section Copy & Isolation', () => {
    it('displays exact different-check explanatory copy when reports with differing check character exist', async () => {
      vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockResolvedValue({
        kind: 'available',
        reports: [],
        isTruncated: false,
        isHighTrustTruncated: false,
        isUnverifiedTruncated: false
      });

      render(<VoiceConfusionPanel currentLocation="10AK" debounceMs={0} />);

      await waitFor(() => {
        expect(screen.getByText(/Reported confusions with a different check character/)).toBeTruthy();
      });

      // Open different-check disclosure
      const diffSummary = screen.getByText(/Reported confusions with a different check character/);
      fireEvent.click(diffSummary);

      // Exact explanatory copy
      expect(
        screen.getByText(
          "Reported location 10KA has check character 'BRAVO' while 10AK has 'NOVEMBER'. The discrepancy would normally be rejected by the check-character step."
        )
      ).toBeTruthy();
    });
  });

  describe('9b. Community reports are visible without opening anything', () => {
    it('shows a submitted 21GH -> S2GH report open at the top and counts it in the summary', async () => {
      vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockResolvedValue({
        kind: 'available',
        reports: [
          baseReport({
            voiced_location: '21GH',
            found_location: 'S2GH',
            provenance: 'community_submitted',
            confirmations_count: 1,
            details: 'Spoke TWO ONE GOLF HOTEL; headset took SECURITY TWO GOLF HOTEL'
          })
        ],
        isTruncated: false,
        isHighTrustTruncated: false,
        isUnverifiedTruncated: false
      });

      const { container } = render(<VoiceConfusionPanel currentLocation="21GH" debounceMs={0} />);

      await waitFor(() => {
        expect(screen.getByText(/Reported location S2GH has check character 'WHISKEY'/)).toBeTruthy();
      });

      // Not inside any collapsed <details>
      const card = screen.getByText(/Reported location S2GH has check character 'WHISKEY'/);
      expect(card.closest('details')).toBeNull();

      // Shown before the close sound-alikes section
      const diffSection = container.querySelector('.vc-section--diff-check')!;
      const closeSection = container.querySelector('.vc-section--close')!;
      expect(diffSection.compareDocumentPosition(closeSection) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

      expect(
        screen.getByRole('button', { name: /Voice confusion: 1 community report · 2 predicted · No close sound-alikes/ })
      ).toBeTruthy();
    });
  });

  describe('9c. Reports update live after anyone submits a correction', () => {
    it('refetches from the database (bypassing the cache) and shows the new report without re-searching', async () => {
      const empty = { kind: 'available' as const, reports: [], isTruncated: false, isHighTrustTruncated: false, isUnverifiedTruncated: false };
      const spy = vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockResolvedValueOnce(empty);

      render(<VoiceConfusionPanel currentLocation="21GH" debounceMs={0} />);
      await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
      expect(spy.mock.calls[0][1]).toEqual({ bypassCache: false });
      expect(screen.queryByText(/Reported location S2GH/)).toBeNull();

      spy.mockResolvedValueOnce({
        ...empty,
        reports: [baseReport({ voiced_location: '21GH', found_location: 'S2GH', provenance: 'community_submitted' })]
      });
      notifyReportsChanged();

      await waitFor(() => {
        expect(screen.getByText(/Reported location S2GH has check character 'WHISKEY'/)).toBeTruthy();
      });
      expect(spy).toHaveBeenCalledTimes(2);
      expect(spy.mock.calls[1]).toEqual(['21GH', { bypassCache: true }]);
    });
  });

  describe('9d. A report shows up whichever of its two locations is searched', () => {
    const evidenceWith = (report: VoiceConfusionReport) => ({
      kind: 'available' as const,
      reports: [report],
      isTruncated: false,
      isHighTrustTruncated: false,
      isUnverifiedTruncated: false
    });

    // 58AM (ROMEO) / S8AM (LIMA): different check characters
    // 03AD / J3AD (both INDIA): same check character
    it.each([
      ['58AM', 'S8AM', '58AM', 'S8AM'],
      ['58AM', 'S8AM', 'S8AM', '58AM'],
      ['03AD', 'J3AD', '03AD', 'J3AD'],
      ['03AD', 'J3AD', 'J3AD', '03AD']
    ])('voiced %s / found %s: searching %s shows %s', async (voiced, found, searched, expected) => {
      vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockResolvedValue(
        evidenceWith(baseReport({ voiced_location: voiced, found_location: found, provenance: 'community_submitted', confirmations_count: 1 }))
      );

      const { container } = render(<VoiceConfusionPanel currentLocation={searched} debounceMs={0} />);

      await waitFor(() => {
        const shown = container.querySelector('.vc-section--diff-check, .vc-section--reported-pairs');
        expect(shown?.textContent).toContain(expected);
      });
      const section = container.querySelector('.vc-section--diff-check, .vc-section--reported-pairs')!;
      expect(section.closest('details')).toBeNull();
    });
  });

  describe('9e. No layout jump on page load', () => {
    it('renders the analysis on the first paint instead of after the input debounce', () => {
      vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockReturnValue(new Promise(() => {}));
      const { container } = render(<VoiceConfusionPanel currentLocation="10AK" debounceMs={300} />);
      // Synchronously, before any timer has run
      expect(container.querySelector('.vc-panel')).toBeTruthy();
      expect(screen.getAllByText(/Voice Confusion Risk Analysis/).length).toBeGreaterThan(0);
    });

    it('keeps evidence that loaded before the first debounce tick, without fetching twice', async () => {
      const spy = vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockResolvedValue({
        kind: 'available',
        reports: [baseReport({ voiced_location: '21GH', found_location: 'S2GH', provenance: 'community_submitted' })],
        isTruncated: false,
        isHighTrustTruncated: false,
        isUnverifiedTruncated: false
      });
      render(<VoiceConfusionPanel currentLocation="21GH" debounceMs={50} />);
      await waitFor(() => expect(screen.getByText(/Reported location S2GH/)).toBeTruthy());
      // Let the mount-time debounce fire; the report must still be on screen
      await new Promise(r => setTimeout(r, 120));
      expect(screen.getByText(/Reported location S2GH/)).toBeTruthy();
      expect(spy).toHaveBeenCalledTimes(1);
    });
  });

  describe('9f. Predicted from reported patterns', () => {
    const noReports = {
      kind: 'available' as const,
      reports: [],
      isTruncated: false,
      isHighTrustTruncated: false,
      isUnverifiedTruncated: false
    };

    it('predicts S8AM for 58AM from the FIVE/SECURITY report, labelled as a prediction, with a one-tap report', async () => {
      vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockResolvedValue(noReports);
      const onReportMixUp = vi.fn();
      const { container } = render(<VoiceConfusionPanel currentLocation="58AM" debounceMs={0} onReportMixUp={onReportMixUp} />);

      const section = await waitFor(() => {
        const el = container.querySelector('.vc-section--predicted') as HTMLElement;
        expect(el).toBeTruthy();
        return el;
      });
      expect(within(section).getByText(/Predicted from reported patterns \(1\)/)).toBeTruthy();
      expect(within(section).getByText(/The headset could take 58AM as S8AM/)).toBeTruthy();
      expect(within(section).getByText(/57DI → S7DI/)).toBeTruthy();
      expect(section.closest('details')).toBeNull();

      fireEvent.click(within(section).getByRole('button', { name: /Seen it\? Report S8AM → 58AM/ }));
      expect(onReportMixUp).toHaveBeenCalledWith('S8AM', '58AM');
    });

    it('flags same-check-character predictions as ones the headset will not catch', async () => {
      vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockResolvedValue(noReports);
      const { container } = render(<VoiceConfusionPanel currentLocation="03AD" debounceMs={0} />);
      await waitFor(() => expect(container.querySelector('.vc-section--predicted')).toBeTruthy());
      expect(screen.getByText(/Same check character \(INDIA\): headset won't catch it/)).toBeTruthy();
    });

    it('does not predict a mix-up that is already reported for the location', async () => {
      vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockResolvedValue({
        ...noReports,
        reports: [baseReport({ voiced_location: '58AM', found_location: 'S8AM', provenance: 'community_submitted' })]
      });
      const { container } = render(<VoiceConfusionPanel currentLocation="58AM" debounceMs={0} />);
      await waitFor(() => expect(screen.getByText(/Reported location S8AM/)).toBeTruthy());
      expect(container.querySelector('.vc-section--predicted')).toBeNull();
    });
  });

  describe('10. Model Details Disclosure: Numeric Distances Kept Strictly Inside', () => {
    it('contains no "%" or numeric decimal distances in default view, with distances visible only when "Model details" is opened', async () => {
      vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockResolvedValue({
        kind: 'available',
        reports: [],
        isTruncated: false,
        isHighTrustTruncated: false,
        isUnverifiedTruncated: false
      });

      render(<VoiceConfusionPanel currentLocation="10AK" debounceMs={0} />);

      await waitFor(() => {
        expect(screen.getByText('10DD')).toBeTruthy();
      });

      const panel = screen.getByRole('region', { name: /Voice Confusion Risk Analysis/i });

      // No percentage symbol
      expect(panel.textContent).not.toContain('%');

      // No score text
      expect(panel.textContent).not.toMatch(/score:\s*\d+/i);

      // In default view, numeric decimal distances (e.g. 0.40) are NOT visible
      expect(screen.queryByText(/model assessment:\s*0\.\d{2}/i)).toBeNull();

      // Open "Model details" disclosure
      const modelDetailsSummary = screen.getAllByText('Model details (model assessment, not a probability)')[0];
      const modelDetails = modelDetailsSummary.closest('details')!;
      modelDetails.open = true;
      fireEvent(modelDetails, new Event('toggle'));

      // Now the numeric distance is visible inside the disclosure
      expect(screen.getByText(/model assessment:\s*0\.\d{2}/i)).toBeTruthy();
    });
  });

  describe('11. Stale In-Flight Request Coordinator', () => {
    it('ignores late response when committed input changes while fetch is in flight', async () => {
      let resolve10AK!: (res: adapterModule.EvidenceResult) => void;
      const p10AK = new Promise<adapterModule.EvidenceResult>(resolve => {
        resolve10AK = resolve;
      });

      vi.spyOn(adapterModule, 'fetchEvidenceForLocation').mockImplementation(async (loc: string) => {
        if (loc === '10AK') {
          return p10AK;
        }
        return {
          kind: 'available',
          reports: [],
          isTruncated: false,
          isHighTrustTruncated: false,
          isUnverifiedTruncated: false
        };
      });

      const { rerender } = render(<VoiceConfusionPanel currentLocation="10AK" debounceMs={0} />);

      // While 10AK fetch is in-flight, input changes to 21EZ
      rerender(<VoiceConfusionPanel currentLocation="21EZ" debounceMs={0} />);

      await waitFor(() => {
        expect(screen.getByText('21DK')).toBeTruthy();
      });

      // Now 10AK's delayed promise resolves with 10DD as an approved report
      resolve10AK({
        kind: 'available',
        reports: [baseReport({ voiced_location: '10AK', found_location: '10DD', status: 'approved' })],
        isTruncated: false,
        isHighTrustTruncated: false,
        isUnverifiedTruncated: false
      });

      await new Promise(r => setTimeout(r, 20));

      // Panel must stay on 21EZ results; 10DD from 10AK must be strictly ignored
      expect(screen.getByText('21DK')).toBeTruthy();
      expect(screen.queryByText('10DD')).toBeNull();
    });
  });
});

describe('Relative codes: where could the item be?', () => {
  afterEach(() => cleanup());

  it('shows possible locations for 28X- with 28BX listed', async () => {
    render(<VoiceConfusionPanel currentLocation="28X-" debounceMs={0} />);
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Where could the item be/ })).toBeTruthy();
    });
    expect(screen.getAllByText('28BX').length).toBeGreaterThan(0);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('opens by default on mobile and names the top location in the summary bar', async () => {
    render(<VoiceConfusionPanel currentLocation="28x-" debounceMs={0} />);
    const summary = await screen.findByRole('button', { name: /Item may be at 28BX/ });
    expect(summary.getAttribute('aria-expanded')).toBe('true');
    expect(summary.closest('section')?.className).toContain('vc-panel--mobile-expanded');
    fireEvent.click(summary);
    expect(summary.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('Relative codes: "Found it?" reporting', () => {
  afterEach(() => cleanup());

  it('calls onReportFoundLocation with the voiced code', async () => {
    const onReport = vi.fn();
    render(<VoiceConfusionPanel currentLocation="28X-" debounceMs={0} onReportFoundLocation={onReport} />);
    const btn = await screen.findByRole('button', { name: /Found it\? Report where the item really was/ });
    fireEvent.click(btn);
    expect(onReport).toHaveBeenCalledWith('28X-');
  });
});
