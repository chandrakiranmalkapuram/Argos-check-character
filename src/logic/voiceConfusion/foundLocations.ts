/**
 * "Where could the item be?" search for unreferenced relative codes (e.g. 28X-, 29X+).
 *
 * A relative code like 28X- ("TWO EIGHT BEFORE X-RAY") is often not a real shelf: it is what
 * the headset heard when the picker said something else (field case: "TWO EIGHT BRAVO X-RAY",
 * 28BX). The main engine only ranks same-check codes (Invariant I2) and treats relative codes as
 * unsupported, so this module answers a different question: which real grammar locations could
 * the picker have been standing at?
 *
 * Two independent signals, both from the existing model (I1, I6 — no new formulas or scores):
 * 1. Location words: the candidate's spoken tokens are model-similar to the voiced code's tokens.
 * 2. Check word: the headset accepted the voiced code's check word, so the candidate's check word
 *    is either identical or model-similar to it (e.g. PAPA heard for QUEBEC, distance 0.52).
 *
 * Every candidate is a format-valid code, not verified to exist in the store (I4).
 */
import { calculateStoreCheckChar } from '../storeCalculator.ts';
import { parseLocationCode } from './grammar.ts';
import { tokenizeStoreLocation } from './tokenizer.ts';
import { buildStoreCheckIndex } from './checkIndex.ts';
import { compareFixedPosition, type TokenAlignmentPair } from './phonetics/comparators.ts';
import { MODEL_SIMILAR_TOKEN_THRESHOLD, getFastTokenDistance } from './phonetics/tokenDistanceTable.ts';
import type { VoiceConfusionReport } from './types.ts';

export type FoundLocationGroup =
  /** A community report says the item was found here after this code was voiced. */
  | 'reported'
  /** The same word mix-up was reported for another location (e.g. BEFORE heard for BRAVO). */
  | 'pattern_reported'
  /** Location words sound alike AND the check word matches or sounds alike: headset would accept. */
  | 'most_likely'
  /** Location words sound alike, but the check word differs: headset would normally reject. */
  | 'location_sounds_alike'
  /** Exactly one location word differs (not model-similar), but the check word matches or sounds alike. */
  | 'check_word_matches';

export type CheckWordMatch = 'same' | 'sound_alike' | 'different';

export interface FoundLocationCandidate {
  location: string;
  spokenText: string;
  checkChar: string;
  group: FoundLocationGroup;
  checkWordMatch: CheckWordMatch;
  checkWordDistance: number;
  differingTokens: number;
  totalDistance: number;
  alignment: TokenAlignmentPair[];
  reportCount?: number;
  /** Reports elsewhere showing the same word mix-up, e.g. "28X- -> 28BX". */
  patternExamples?: string[];
  explanation: string;
}

export interface FoundLocationResult {
  isApplicable: boolean;
  inputLocation: string;
  inputCheckChar?: string;
  inputSpokenText?: string;
  candidates: FoundLocationCandidate[];
  totalScanned: number;
}

const GROUP_ORDER: Record<FoundLocationGroup, number> = {
  reported: 0,
  pattern_reported: 1,
  most_likely: 2,
  location_sounds_alike: 3,
  check_word_matches: 4
};

/**
 * Word mix-ups confirmed in the field, used even when community evidence is unavailable.
 * Key: "<word the headset heard>><word that was said>".
 */
export const KNOWN_WORD_CONFUSIONS: Readonly<Record<string, readonly string[]>> = {
  'BEFORE>BRAVO': ['28X- -> 28BX']
};

/**
 * Learns spoken-word mix-ups from reports whose voiced and found codes have the same number
 * of spoken words and differ in at most two of them.
 */
export function learnWordConfusions(
  reports: readonly VoiceConfusionReport[]
): Map<string, string[]> {
  const patterns = new Map<string, string[]>();
  for (const [key, examples] of Object.entries(KNOWN_WORD_CONFUSIONS)) patterns.set(key, [...examples]);

  for (const rep of reports) {
    if (rep.status === 'flagged' || rep.status === 'rejected' || rep.status === 'archived') continue;
    const voiced = (rep.voiced_location_norm || rep.voiced_location || rep.heard_location || '').toUpperCase();
    const found = (rep.found_location_norm || rep.found_location || rep.actual_location || '').toUpperCase();
    if (!voiced || !found || voiced === found) continue;

    const a = tokenizeStoreLocation(voiced);
    const b = tokenizeStoreLocation(found);
    if (a.length !== b.length) continue;
    const diffs = a.map((t, i) => [t.word, b[i].word] as const).filter(([x, y]) => x !== y);
    if (diffs.length === 0 || diffs.length > MAX_DIFFERING_TOKENS) continue;

    const example = `${voiced} -> ${found}`;
    for (const [heard, said] of diffs) {
      const key = `${heard}>${said}`;
      const list = patterns.get(key) ?? [];
      if (!list.includes(example)) list.push(example);
      patterns.set(key, list);
    }
  }
  return patterns;
}

const MAX_DIFFERING_TOKENS = 2;

/** True for relative codes the tokenizer speaks as "<digit> <digit> BEFORE|AFTER <letter>". */
export function isRelativeLocationCode(raw: string): boolean {
  const parsed = parseLocationCode(raw);
  return (
    parsed.kind === 'unsupported' &&
    parsed.reason === 'relative_marker' &&
    /^\d\d[A-Z][+-]$/.test(parsed.normalized)
  );
}

function checkWordMatchOf(distance: number): CheckWordMatch {
  if (distance === 0) return 'same';
  return distance <= MODEL_SIMILAR_TOKEN_THRESHOLD ? 'sound_alike' : 'different';
}

function describe(
  inputSpoken: string,
  inputCheck: string,
  c: Omit<FoundLocationCandidate, 'explanation'>
): string {
  const words = c.alignment
    .filter(p => p.distance > 0)
    .map(p => `"${p.tokenA}" / "${p.tokenB}" (${p.distance.toFixed(2)})`)
    .join(', ');
  const check =
    c.checkWordMatch === 'same'
      ? `same check word ${inputCheck}, so the headset would accept it`
      : c.checkWordMatch === 'sound_alike'
      ? `check word ${c.checkChar} sounds like ${inputCheck} (${c.checkWordDistance.toFixed(2)}), so the headset may accept it`
      : `check word ${c.checkChar} differs from ${inputCheck}, so the headset would normally reject it`;
  const reported = c.reportCount
    ? `Reported by pickers (${c.reportCount}). `
    : c.patternExamples?.length
    ? `Same word mix-up reported elsewhere (${c.patternExamples.join(', ')}). `
    : '';
  return `${reported}"${c.spokenText}" vs "${inputSpoken}": ${words || 'identical words'}; ${check}. Model assessment.`;
}

/**
 * Lists real grammar locations the picker could have been at when the headset recorded a
 * relative code. Returns isApplicable = false for any other input.
 */
export function suggestFoundLocations(
  rawInput: string,
  options: {
    /** Reports for this exact code (direct evidence). */
    communityReports?: readonly VoiceConfusionReport[];
    /** All active reports, used to learn word mix-ups such as BEFORE heard for BRAVO. */
    allReports?: readonly VoiceConfusionReport[];
  } = {}
): FoundLocationResult {
  const input = rawInput.trim().toUpperCase();
  if (!isRelativeLocationCode(input)) {
    return { isApplicable: false, inputLocation: input, candidates: [], totalScanned: 0 };
  }

  const calc = calculateStoreCheckChar(input);
  const inputCheck = calc.checkChar;
  const inputSpoken = calc.spokenText;
  const inputTokens = tokenizeStoreLocation(input);

  // Community reports where this exact code was voiced
  const seenReportIds = new Set<string>();
  const allInputReports = [...(options.communityReports ?? []), ...(options.allReports ?? [])].filter(r => {
    if (seenReportIds.has(r.id)) return false;
    seenReportIds.add(r.id);
    return true;
  });

  const reportCounts = new Map<string, number>();
  for (const rep of allInputReports) {
    if (rep.status === 'flagged' || rep.status === 'rejected' || rep.status === 'archived') continue;
    const voiced = (rep.voiced_location_norm || rep.voiced_location || rep.heard_location || '').toUpperCase();
    const found = (rep.found_location_norm || rep.found_location || rep.actual_location || '').toUpperCase();
    if (voiced === input && found && found !== input) {
      reportCounts.set(found, (reportCounts.get(found) ?? 0) + (rep.confirmations_count || 1));
    }
  }

  const wordConfusions = learnWordConfusions(allInputReports);

  const { index } = buildStoreCheckIndex();
  const candidates: FoundLocationCandidate[] = [];
  let totalScanned = 0;

  for (const [checkChar, codes] of index) {
    const checkWordDistance = getFastTokenDistance(inputCheck, checkChar);
    const checkWordMatch = checkWordMatchOf(checkWordDistance);

    for (const code of codes) {
      totalScanned++;
      const reportCount = reportCounts.get(code);
      const tokens = tokenizeStoreLocation(code);
      if (tokens.length !== inputTokens.length && !reportCount) continue;

      const { alignment, totalDistance } = compareFixedPosition(inputTokens, tokens);
      const differing = alignment.filter(p => p.distance > 0);
      const allNear = differing.every(p => p.distance <= MODEL_SIMILAR_TOKEN_THRESHOLD);
      const checkOk = checkWordMatch !== 'different';

      // Every differing word pair must be a reported mix-up (heard word -> said word)
      const patternExamples =
        differing.length > 0 && differing.length <= MAX_DIFFERING_TOKENS
          ? differing.every(p => wordConfusions.has(`${p.tokenA}>${p.tokenB}`))
            ? [...new Set(differing.flatMap(p => wordConfusions.get(`${p.tokenA}>${p.tokenB}`) ?? []))]
            : undefined
          : undefined;

      let group: FoundLocationGroup | null = null;
      if (reportCount) group = 'reported';
      else if (patternExamples) group = 'pattern_reported';
      else if (differing.length <= MAX_DIFFERING_TOKENS && allNear) {
        group = checkOk ? 'most_likely' : 'location_sounds_alike';
      } else if (differing.length === 1 && checkOk) group = 'check_word_matches';
      if (!group) continue;

      const base = {
        location: code,
        spokenText: calculateStoreCheckChar(code).spokenText,
        checkChar,
        group,
        checkWordMatch,
        checkWordDistance,
        differingTokens: differing.length,
        totalDistance,
        alignment,
        reportCount,
        patternExamples
      };
      candidates.push({ ...base, explanation: describe(inputSpoken, inputCheck, base) });
    }
  }

  candidates.sort(
    (a, b) =>
      GROUP_ORDER[a.group] - GROUP_ORDER[b.group] ||
      (b.reportCount ?? 0) - (a.reportCount ?? 0) ||
      a.differingTokens - b.differingTokens ||
      a.totalDistance + a.checkWordDistance - (b.totalDistance + b.checkWordDistance) ||
      a.location.localeCompare(b.location)
  );

  return {
    isApplicable: true,
    inputLocation: input,
    inputCheckChar: inputCheck,
    inputSpokenText: inputSpoken,
    candidates,
    totalScanned
  };
}
