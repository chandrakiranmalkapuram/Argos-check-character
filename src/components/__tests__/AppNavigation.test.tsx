// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { App } from '../../App.tsx';
import * as evidenceAdapter from '../../voiceConfusion/evidenceAdapter.ts';

vi.mock('../../voiceConfusion/service.ts', async importOriginal => {
  const actual = await importOriginal<typeof import('../../voiceConfusion/service.ts')>();
  return {
    ...actual,
    getCurrentUser: vi.fn().mockResolvedValue(null),
    onAuthStateChange: vi.fn(() => () => {})
  };
});

describe('main navigation', () => {
  beforeEach(() => {
    vi.spyOn(evidenceAdapter, 'fetchEvidenceForLocation').mockResolvedValue({
      kind: 'available',
      reports: [],
      isTruncated: false,
      isHighTrustTruncated: false,
      isUnverifiedTruncated: false
    });
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('lives in the header and is the same element on every section', () => {
    render(<App />);
    const header = document.querySelector('header.app-header') as HTMLElement;
    const nav = within(header).getByRole('tablist', { name: 'Main sections' });

    const voiceTab = within(nav).getByRole('tab', { name: /Voice reference/ });
    fireEvent.click(voiceTab);
    expect(voiceTab.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('heading', { name: 'Voice reference' })).toBeTruthy();
    // Still the same navigation, still in the header
    expect(within(header).getByRole('tablist', { name: 'Main sections' })).toBe(nav);

    fireEvent.click(within(nav).getByRole('tab', { name: /Calculator/ }));
    expect(screen.getByTestId('location-query-input')).toBeTruthy();
  });

  it('names the Voice reference sections in plain words', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('tab', { name: /Voice reference/ }));
    const sections = screen.getByRole('tablist', { name: 'Voice reference sections' });
    expect(within(sections).getAllByRole('tab').map(t => t.querySelector('.vr-tab-label')?.textContent)).toEqual([
      'Reported mix-ups',
      'Report a mix-up',
      'Code not found'
    ]);
  });
});
