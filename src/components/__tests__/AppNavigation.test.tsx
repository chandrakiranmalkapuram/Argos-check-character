// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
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

describe('phone typing mode (keyboard open)', () => {
  const setPointer = (coarse: boolean) => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: coarse && query.includes('coarse'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    })) as unknown as typeof window.matchMedia;
  };

  beforeEach(() => {
    vi.spyOn(evidenceAdapter, 'fetchEvidenceForLocation').mockResolvedValue({
      kind: 'available',
      reports: [],
      isTruncated: false,
      isHighTrustTruncated: false,
      isUnverifiedTruncated: false
    });
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    document.documentElement.classList.remove('is-typing');
  });

  it('switches to the compact layout while typing on a touch screen and back after Done', async () => {
    setPointer(true);
    render(<App />);
    const input = screen.getByTestId('location-query-input');

    fireEvent.focusIn(input);
    expect(document.documentElement.classList.contains('is-typing')).toBe(true);

    fireEvent.focusOut(input);
    await new Promise(r => setTimeout(r, 200));
    expect(document.documentElement.classList.contains('is-typing')).toBe(false);
  });

  it('marks the success status so the compact layout can drop it, but not errors', () => {
    setPointer(true);
    render(<App />);
    const input = screen.getByTestId('location-query-input');
    expect(screen.getByTestId('calculation-status').className).toContain('input-status-hint--ok');

    fireEvent.change(input, { target: { value: '10A' } });
    expect(screen.getByTestId('calculation-status').className).not.toContain('input-status-hint--ok');
  });

  it('never applies on a mouse-driven desktop', () => {
    setPointer(false);
    render(<App />);
    fireEvent.focusIn(screen.getByTestId('location-query-input'));
    expect(document.documentElement.classList.contains('is-typing')).toBe(false);
  });
});

describe('reporting a predicted mix-up', () => {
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

  it('opens the report form with both codes filled in', async () => {
    render(<App />);
    fireEvent.change(screen.getByTestId('location-query-input'), { target: { value: '58AM' } });

    const reportButton = await screen.findByRole('button', { name: /Seen it\? Report S8AM → 58AM/ }, { timeout: 2000 });
    fireEvent.click(reportButton);

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Report a mix-up' })).toBeTruthy());
    expect((screen.getByLabelText(/Code the headset said or heard/) as HTMLInputElement).value).toBe('S8AM');
    expect((screen.getByLabelText(/The real shelf/) as HTMLInputElement).value).toBe('58AM');
  });
});

