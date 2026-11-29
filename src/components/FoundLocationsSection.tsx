import React, { useEffect, useMemo, useState } from 'react';
import {
  suggestFoundLocations,
  type FoundLocationCandidate,
  type FoundLocationGroup
} from '../logic/voiceConfusion/foundLocations.ts';
import { getAllActiveReports } from '../voiceConfusion/service.ts';
import type { VoiceConfusionReport } from '../logic/voiceConfusion/types.ts';

interface FoundLocationsSectionProps {
  location: string;
  onSelectLocation?: (location: string) => void;
  /** Opens the report form with this voiced code filled in. */
  onReportFoundLocation?: (voicedLocation: string) => void;
}

const GROUP_TITLES: Record<FoundLocationGroup, string> = {
  reported: 'Reported: item found here',
  pattern_reported: 'Same mix-up reported before',
  most_likely: 'Most likely: location and check word both sound alike',
  location_sounds_alike: 'Location sounds alike (check word differs)',
  check_word_matches: 'Check word matches (one location word differs)'
};

const GROUPS_OPEN_BY_DEFAULT: FoundLocationGroup[] = ['reported', 'pattern_reported', 'most_likely'];
const COLLAPSED_LIMIT = 6;

const REPORTS_TTL_MS = 5 * 60 * 1000;
let cache: { at: number; reports: VoiceConfusionReport[] } | null = null; // module-level, 5 min TTL
const freshCache = () => (cache && Date.now() - cache.at < REPORTS_TTL_MS ? cache.reports : null);

/**
 * "Where could the item be?" list for relative codes (e.g. 28X-, 29X-), which are often not
 * real shelves but what the headset heard instead of the real location.
 */
export const FoundLocationsSection: React.FC<FoundLocationsSectionProps> = ({
  location,
  onSelectLocation,
  onReportFoundLocation
}) => {
  const [reports, setReports] = useState<VoiceConfusionReport[]>(() => freshCache() ?? []);
  const [isLoading, setIsLoading] = useState(() => freshCache() === null);
  const [expanded, setExpanded] = useState<Partial<Record<FoundLocationGroup, boolean>>>({});

  useEffect(() => {
    if (freshCache() !== null) return;
    let active = true;
    getAllActiveReports()
      .then(list => {
        cache = { at: Date.now(), reports: list };
        if (active) setReports(list);
      })
      .catch(() => {
        if (active) setReports([]);
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const result = useMemo(
    () => suggestFoundLocations(location, { allReports: reports }),
    [location, reports]
  );

  if (!result.isApplicable) return null;

  const grouped = new Map<FoundLocationGroup, FoundLocationCandidate[]>();
  for (const c of result.candidates) {
    const list = grouped.get(c.group) ?? [];
    list.push(c);
    grouped.set(c.group, list);
  }

  return (
    <div className="vc-section vc-found-locations" aria-labelledby="vc-found-heading">
      <h4 id="vc-found-heading" className="vc-section-title">
        Where could the item be? ({result.candidates.length})
      </h4>
      <p className="vc-found-intro">
        <strong>{result.inputLocation}</strong> ("{result.inputSpokenText}", check {result.inputCheckChar}) may not be a
        real shelf. These are real location formats the headset could have mis-heard as this code. Check the shelf
        labels before moving stock.
        {isLoading && <span className="vc-badge vc-badge--loading" style={{ marginLeft: '0.5rem' }}>Loading reports...</span>}
      </p>

      {result.candidates.length === 0 && (
        <p className="vc-found-intro">No close sound-alike locations found under the current model.</p>
      )}

      {Array.from(grouped.entries()).map(([group, items]) => {
        const isOpen = expanded[group] ?? GROUPS_OPEN_BY_DEFAULT.includes(group);
        const visible = isOpen ? items : items.slice(0, Math.min(items.length, GROUPS_OPEN_BY_DEFAULT.includes(group) ? COLLAPSED_LIMIT : 0));
        return (
          <div key={group} className={`vc-found-group vc-found-group--${group}`}>
            <button
              type="button"
              className="vc-found-group-title"
              aria-expanded={isOpen}
              onClick={() => setExpanded(e => ({ ...e, [group]: !isOpen }))}
            >
              {GROUP_TITLES[group]} ({items.length}) <span aria-hidden="true">{isOpen ? '▾' : '▸'}</span>
            </button>
            {visible.length > 0 && (
              <div className="vc-candidates-list" role="list">
                {visible.map(c => (
                  <article key={c.location} className="vc-found-card" role="listitem">
                    <div className="vc-candidate-header">
                      <button
                        type="button"
                        className="vc-candidate-code vc-found-code"
                        onClick={() => onSelectLocation?.(c.location)}
                        title={`Inspect ${c.location}`}
                      >
                        {c.location}
                      </button>
                      <span className="vc-found-spoken">"{c.spokenText}"</span>
                      <span className={`vc-badge vc-found-check vc-found-check--${c.checkWordMatch}`}>
                        Check {c.checkChar}
                        {c.checkWordMatch === 'same' && ' (same)'}
                        {c.checkWordMatch === 'sound_alike' && ' (sounds alike)'}
                      </span>
                    </div>
                    <p className="vc-found-explanation">{c.explanation}</p>
                  </article>
                ))}
              </div>
            )}
          </div>
        );
      })}

      {onReportFoundLocation && (
        <button
          type="button"
          className="vc-btn vc-btn-secondary vc-found-report-btn"
          onClick={() => onReportFoundLocation(result.inputLocation)}
        >
          Found it? Report where the item really was &rarr;
        </button>
      )}
    </div>
  );
};
