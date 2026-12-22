/**
 * Predictions from reported patterns.
 *
 * Each pattern is a kind of mistake the headset has actually made, taken from a
 * report in the community database or the reference examples (never invented).
 * Applying the pattern to another location predicts a mix-up nobody has reported
 * for that location yet. Predictions are shown as predictions, never as reports,
 * and are not used as evidence by the suggestion engine.
 *
 * Pure: no network, no React.
 */

import { calculateStoreCheckChar } from '../storeCalculator.ts';

export type PatternBasis = 'picker_report' | 'reference_example';

export interface ReportedPattern {
  id: string;
  /** Plain description, e.g. "FIVE taken as SECURITY". */
  description: string;
  /** The report(s) the pattern comes from, real shelf first: "57DI → S7DI". */
  example: string;
  basis: PatternBasis;
  /** Real shelf code -> code the headset could take it as (null if the pattern does not apply). */
  toHeard: (realCode: string) => string | null;
  /** Code the headset took -> real shelf it could have been. */
  toReal: (heardCode: string) => string | null;
}

const swap = (re: RegExp, build: (m: RegExpExecArray) => string) => (code: string) => {
  const m = re.exec(code);
  return m ? build(m) : null;
};

/** Patterns in order of how directly a report supports them. */
export const REPORTED_PATTERNS: readonly ReportedPattern[] = [
  {
    id: 'five-security',
    description: 'FIVE taken as SECURITY',
    example: '57DI → S7DI',
    basis: 'picker_report',
    toHeard: swap(/^5(\d[A-Z]{2})$/, m => `S${m[1]}`),
    toReal: swap(/^S(\d[A-Z]{2})$/, m => `5${m[1]}`)
  },
  {
    id: 'two-one-security-two',
    description: 'TWO ONE taken as SECURITY TWO',
    example: '21GH → S2GH',
    basis: 'picker_report',
    toHeard: swap(/^21([A-Z]{2})$/, m => `S2${m[1]}`),
    toReal: swap(/^S2([A-Z]{2})$/, m => `21${m[1]}`)
  },
  {
    id: 'golf-bulk',
    description: 'GOLF taken as BULK',
    example: '37GZ → Z37Z',
    basis: 'picker_report',
    toHeard: swap(/^(\d{2})G([A-Z])$/, m => `Z${m[1]}${m[2]}`),
    toReal: swap(/^Z(\d{2})([A-Z])$/, m => `${m[1]}G${m[2]}`)
  },
  {
    id: 'zero-jewellery',
    description: 'ZERO taken as JEWELLERY',
    example: '07BB → J7BB',
    basis: 'picker_report',
    toHeard: swap(/^0(\d[A-Z]{2})$/, m => `J${m[1]}`),
    toReal: swap(/^J(\d[A-Z]{2})$/, m => `0${m[1]}`)
  },
  {
    id: 'bravo-before',
    description: 'BRAVO taken as BEFORE',
    example: '28BX → 28X-',
    basis: 'picker_report',
    toHeard: swap(/^(\d{2})B([A-Z])$/, m => `${m[1]}${m[2]}-`),
    toReal: swap(/^(\d{2})([A-Z])-$/, m => `${m[1]}B${m[2]}`)
  },
  {
    id: 'two-jewellery-golf-alpha',
    description: 'TWO taken as JEWELLERY and GOLF as ALPHA',
    example: '27GO → J7AO',
    basis: 'picker_report',
    toHeard: swap(/^2(\d)G([A-Z])$/, m => `J${m[1]}A${m[2]}`),
    toReal: swap(/^J(\d)A([A-Z])$/, m => `2${m[1]}G${m[2]}`)
  },
  {
    id: 'two-three-zulu-charlie',
    description: 'TWO taken as THREE and ZULU as CHARLIE',
    example: '26ZF → 36CF',
    basis: 'picker_report',
    toHeard: swap(/^2(\d)Z([A-Z])$/, m => `3${m[1]}C${m[2]}`),
    toReal: swap(/^3(\d)C([A-Z])$/, m => `2${m[1]}Z${m[2]}`)
  },
  {
    id: 'alpha-papa',
    description: 'ALPHA taken as PAPA',
    example: '40AO → 40PO',
    basis: 'picker_report',
    toHeard: swap(/^(\d{2})A([A-Z])$/, m => `${m[1]}P${m[2]}`),
    toReal: swap(/^(\d{2})P([A-Z])$/, m => `${m[1]}A${m[2]}`)
  },
  {
    id: 'bravo-end-bulk',
    description: 'BRAVO at the end taken as BULK at the start',
    example: '41EB → Z41E',
    basis: 'picker_report',
    toHeard: swap(/^(\d{2}[A-Z])B$/, m => `Z${m[1]}`),
    toReal: swap(/^Z(\d{2}[A-Z])$/, m => `${m[1]}B`)
  },
  {
    // Both digits count the same towards the check character, so this never changes it
    id: 'bulk-digit-swap',
    description: 'The two digits of a bulk code swapped',
    example: 'Z06S → Z60S',
    basis: 'picker_report',
    toHeard: swap(/^Z(\d)(\d)([A-Z])$/, m => (m[1] === m[2] ? '' : `Z${m[2]}${m[1]}${m[3]}`)),
    toReal: swap(/^Z(\d)(\d)([A-Z])$/, m => (m[1] === m[2] ? '' : `Z${m[2]}${m[1]}${m[3]}`))
  },
  {
    id: 'zero-security',
    description: 'ZERO taken as SECURITY',
    example: '01PG → S1PG',
    basis: 'reference_example',
    toHeard: swap(/^0(\d[A-Z]{2})$/, m => `S${m[1]}`),
    toReal: swap(/^S(\d[A-Z]{2})$/, m => `0${m[1]}`)
  }
];

export interface PatternPrediction {
  /** The other code of the predicted mix-up. */
  location: string;
  /** Which side the searched code is on. */
  searchedIs: 'real' | 'heard';
  /** The pair as it would be reported: what the headset took, and the real shelf. */
  heardCode: string;
  realCode: string;
  checkChar: string;
  searchedCheckChar: string;
  /** Same check character: the check-word step would not catch this mix-up. */
  sameCheckChar: boolean;
  spokenText: string;
  pattern: ReportedPattern;
}

/**
 * Predicts mix-ups for a code from the reported patterns, both directions:
 * as a real shelf (what the headset could take it as) and as a code the headset
 * gave (which real shelf it could have been). Only valid, different codes.
 */
export function predictFromReportedPatterns(rawCode: string): PatternPrediction[] {
  const code = rawCode.trim().toUpperCase();
  const searched = calculateStoreCheckChar(code);
  if (!code || !searched.isValid) return [];

  const predictions: PatternPrediction[] = [];
  const seen = new Set<string>();

  for (const pattern of REPORTED_PATTERNS) {
    const sides: Array<['real' | 'heard', string | null]> = [
      ['real', pattern.toHeard(code)],
      ['heard', pattern.toReal(code)]
    ];
    for (const [searchedIs, other] of sides) {
      if (!other || other === code || seen.has(other)) continue;
      const result = calculateStoreCheckChar(other);
      if (!result.isValid) continue;
      seen.add(other);
      predictions.push({
        location: other,
        searchedIs,
        heardCode: searchedIs === 'real' ? other : code,
        realCode: searchedIs === 'real' ? code : other,
        checkChar: result.checkChar,
        searchedCheckChar: searched.checkChar,
        sameCheckChar: result.checkChar === searched.checkChar,
        spokenText: result.spokenText,
        pattern
      });
    }
  }

  // The dangerous ones first: same check character means the headset will not catch it
  return predictions.sort((a, b) => Number(b.sameCheckChar) - Number(a.sameCheckChar));
}
