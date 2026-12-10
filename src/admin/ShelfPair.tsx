import React from 'react';
import { calculateStoreCheckChar } from '../logic/index.ts';

/** Check word for a Store code, or null when the code has none. */
function checkWord(code: string): string | null {
  const word = calculateStoreCheckChar(code).checkChar;
  return !word || word === 'NULL' || word === 'UNKNOWN' ? null : word;
}

interface ShelfPairProps {
  voiced: string;
  found: string;
}

/**
 * The two codes drawn as shelf-edge labels, each with its check word. The check
 * words matter when reviewing: if they match, the headset cannot catch the mistake.
 */
export const ShelfPair: React.FC<ShelfPairProps> = ({ voiced, found }) => {
  const voicedWord = checkWord(voiced);
  const foundWord = checkWord(found);
  const isSameWord = voicedWord !== null && voicedWord === foundWord;

  return (
    <div className="shelf-pair">
      <div className="shelf-label">
        <span className="shelf-label-caption">Headset took</span>
        <span className="shelf-label-code">{voiced}</span>
        <span className="shelf-label-word">{voicedWord ?? 'No check word'}</span>
      </div>
      <svg className="shelf-pair-arrow" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
        <line x1="4" y1="12" x2="19" y2="12" />
        <polyline points="13 6 19 12 13 18" />
      </svg>
      <div className="shelf-label shelf-label--real">
        <span className="shelf-label-caption">Real shelf</span>
        <span className="shelf-label-code">{found}</span>
        <span className="shelf-label-word">{foundWord ?? 'No check word'}</span>
      </div>
      {isSameWord && <p className="shelf-pair-match">Same check word, so the headset can’t catch this one.</p>}
    </div>
  );
};
