import { calculateStoreCheckChar } from '../logic/storeCalculator.ts';
import { normaliseLocationCode } from './normalizer.ts';

/**
 * The store check character for a code typed into the report form, or null
 * while the code is not a complete shelf code yet (fewer than 4 characters,
 * a partial code such as 28X-, or a longer code).
 */
export function reportCheckCharacter(code: string): string | null {
  const normalised = normaliseLocationCode(code);
  if (!normalised) return null;
  const result = calculateStoreCheckChar(normalised);
  if (!result.isValid) return null;
  if (result.kind === 'fixed') return result.checkChar;
  return /^[A-Z0-9]{4}$/.test(normalised) ? result.checkChar : null;
}

/** The shared check character when both codes are complete and give the same one. */
export function sharedCheckCharacter(voiced: string, found: string): string | null {
  const a = reportCheckCharacter(voiced);
  const b = reportCheckCharacter(found);
  return a && a === b ? a : null;
}
