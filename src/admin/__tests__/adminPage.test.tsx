// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { App } from '../../App.tsx';
import {
  fetchModerationQueue,
  fetchReviewCounts,
  flagReport,
  removeAdmin,
  resetTestStore,
  searchCommunityReports,
  setTestCurrentUser,
  signInWithPassword,
  signOutUser,
  submitLocationCorrection,
  updateReportStatus
} from '../../voiceConfusion/service.ts';

const isPublic = async (code: string) => (await searchCommunityReports({ query: code })).totalCount > 0;

async function signIn(email: string) {
  fireEvent.change(await screen.findByLabelText('Email', {}, { timeout: 5000 }), { target: { value: email } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'any password' } });
  fireEvent.click(screen.getByRole('button', { name: 'Log in' }));
}

describe('admin page', () => {
  beforeEach(async () => {
    resetTestStore();
    window.localStorage.clear();
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    await submitLocationCorrection({ voiced_location: '61AB', found_location: '61BA', details: 'Noisy aisle' }, 'client-hash-1');
    window.location.hash = '#admin';
  });

  afterEach(() => {
    cleanup();
    window.location.hash = '';
    vi.restoreAllMocks();
  });

  it('asks for a sign-in and shows no reports before it', async () => {
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Admin login' }, { timeout: 5000 })).toBeTruthy();
    expect(screen.queryByText('61AB')).toBeNull();
  });

  it('turns away an account without admin access', async () => {
    render(<App />);
    await signIn('picker@store.test');
    expect(await screen.findByRole('heading', { name: /can’t review reports/ })).toBeTruthy();
    expect(screen.queryByText('61AB')).toBeNull();
    expect(screen.queryByRole('link', { name: /^Admin,/ })).toBeNull();
  });

  it('publishes a waiting report on approve, and takes it back on undo', async () => {
    render(<App />);
    await signIn('admin@stockroom.test');
    const approve = await screen.findByRole('button', { name: 'Approve 61AB to 61BA' });
    expect(await screen.findByRole('link', { name: 'Admin, 1 waiting' })).toBeTruthy();
    expect(await isPublic('61AB')).toBe(false);

    fireEvent.click(approve);
    expect(await screen.findByText('61AB → 61BA is published.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve 61AB to 61BA' })).toBeNull();
    expect(await isPublic('61AB')).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByRole('button', { name: 'Approve 61AB to 61BA' })).toBeTruthy();
    expect(await isPublic('61AB')).toBe(false);
  });

  it('approves several reports at once, and takes them all back on undo', async () => {
    await submitLocationCorrection({ voiced_location: '62AB', found_location: '62BA' }, 'client-hash-2');
    await submitLocationCorrection({ voiced_location: '63AB', found_location: '63BA' }, 'client-hash-3');
    render(<App />);
    await signIn('admin@stockroom.test');
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select all 3' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select 63AB to 63BA' }));
    fireEvent.click(screen.getByRole('button', { name: 'Approve 2' }));

    expect(await screen.findByText('2 reports are published.')).toBeTruthy();
    expect(await Promise.all(['61AB', '62AB', '63AB'].map(isPublic))).toEqual([true, true, false]);

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByRole('checkbox', { name: 'Select all 3' })).toBeTruthy();
    expect(await Promise.all(['61AB', '62AB'].map(isPublic))).toEqual([false, false]);
  });

  it('never changes a ticked report that a search has hidden', async () => {
    for (const n of ['62', '63', '64']) {
      await submitLocationCorrection({ voiced_location: `${n}AB`, found_location: `${n}BA`, details: n === '62' ? '' : 'Cold aisle' }, `client-${n}`);
    }
    render(<App />);
    await signIn('admin@stockroom.test');
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select all 4' }));
    fireEvent.change(screen.getByLabelText('Find a code or note'), { target: { value: 'cold' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reject 2' }));
    expect(await screen.findByText('2 reports were rejected.')).toBeTruthy();
    expect((await fetchModerationQueue('pending')).map(r => r.voiced_location).sort()).toEqual(['61AB', '62AB']);
  });

  it('rejects a report and lists it under Rejected', async () => {
    render(<App />);
    await signIn('admin@stockroom.test');
    fireEvent.click(await screen.findByRole('button', { name: 'Reject 61AB to 61BA' }));
    await screen.findByText('61AB → 61BA was rejected.');

    fireEvent.click(screen.getByRole('button', { name: /^Rejected/ }));
    expect(await screen.findByRole('button', { name: 'Approve 61AB to 61BA' })).toBeTruthy();
    expect(await isPublic('61AB')).toBe(false);
  });

  it('lets an admin add another admin, who can then add more', async () => {
    render(<App />);
    await signIn('admin@stockroom.test');
    fireEvent.click(await screen.findByRole('button', { name: 'Manage admins' }));
    fireEvent.change(await screen.findByLabelText('Their email'), { target: { value: 'Second@Store.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add admin' }));
    expect(await screen.findByText('demo-any-password')).toBeTruthy();
    expect(await screen.findByText('Added by admin@stockroom.test')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Sign Out' }));
    await signIn('second@store.test');
    fireEvent.click(await screen.findByRole('button', { name: 'Manage admins' }));
    fireEvent.change(await screen.findByLabelText('Their email'), { target: { value: 'third@store.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add admin' }));
    expect(await screen.findByText('Added by second@store.test')).toBeTruthy();
  });

  it('lets only the owner remove an admin, after confirming', async () => {
    render(<App />);
    await signIn('admin@stockroom.test');
    fireEvent.click(await screen.findByRole('button', { name: 'Manage admins' }));
    for (const email of ['second@store.test', 'third@store.test']) {
      fireEvent.change(await screen.findByLabelText('Their email'), { target: { value: email } });
      fireEvent.click(screen.getByRole('button', { name: 'Add admin' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Done' }));
    }
    // The owner can't remove themselves
    expect(screen.queryByRole('button', { name: 'Remove admin@stockroom.test' })).toBeNull();

    fireEvent.click(await screen.findByRole('button', { name: 'Remove third@store.test' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove third@store.test' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove admin' }));
    expect(await screen.findByText('third@store.test is no longer an admin.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove third@store.test' })).toBeNull();

    // Another admin sees everyone but can't remove anyone
    fireEvent.click(screen.getByRole('button', { name: 'Sign Out' }));
    await signIn('second@store.test');
    fireEvent.click(await screen.findByRole('button', { name: 'Manage admins' }));
    expect(await screen.findByText('admin@stockroom.test')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
    expect((await removeAdmin('admin@stockroom.test')).error).toContain('Only the owner');

    // The removed admin no longer gets in
    fireEvent.click(screen.getByRole('button', { name: 'Sign Out' }));
    await signIn('third@store.test');
    expect(await screen.findByRole('heading', { name: /can’t review reports/ })).toBeTruthy();
  });

  it('shows admins how many devices use the site, and how to read it without the chart', async () => {
    render(<App />);
    await signIn('admin@stockroom.test');
    fireEvent.click(await screen.findByRole('button', { name: 'Usage' }));
    expect(await screen.findByRole('heading', { name: 'Devices that used the site' })).toBeTruthy();
    expect(screen.getByText('Last 7 days').nextElementSibling?.textContent).toBe('31');
    expect(screen.getAllByRole('row', { hidden: true })).toHaveLength(31); // a heading and 30 days
    fireEvent.click(screen.getByRole('button', { name: 'Back to reports' }));
    expect(await screen.findByRole('heading', { name: 'Review reports' })).toBeTruthy();
  });

  it('lets anyone stop their device being counted', () => {
    window.location.hash = '';
    render(<App />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Don’t count this device' })[0]);
    expect(screen.queryByRole('button', { name: 'Don’t count this device' })).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'Count it again' })[0]);
    expect(screen.getAllByRole('button', { name: 'Don’t count this device' }).length).toBeGreaterThan(0);
  });

  it('does not offer admin management to a moderator', async () => {
    render(<App />);
    await signIn('moderator@stockroom.test');
    expect(await screen.findByRole('heading', { name: 'Review reports' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Manage admins' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Usage' })).toBeNull();
  });

  it('makes a new admin replace the starting password before anything else', async () => {
    setTestCurrentUser({
      id: 'new', email: 'new@store.test', role: 'admin', isModerator: true, isAdmin: true, mustChangePassword: true
    });
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Choose your own password' }, { timeout: 5000 })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'short' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save password' }));
    expect((await screen.findByRole('alert')).textContent).toContain('at least 10');
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'long enough now' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save password' }));
    expect(await screen.findByRole('heading', { name: 'Review reports' })).toBeTruthy();
  });

  it('opens from the login button in the header', async () => {
    window.location.hash = '';
    render(<App />);
    expect(screen.getByRole('link', { name: 'Admin login' }).getAttribute('href')).toBe('#admin');
  });

  it('never asks visitors to sign in to report a mix-up', async () => {
    window.location.hash = '';
    render(<App />);
    fireEvent.click(screen.getByRole('tab', { name: /Voice reference/ }));
    fireEvent.click(screen.getByRole('tab', { name: /Report a mix-up/ }));
    expect(screen.queryByRole('button', { name: /sign in|log in/i })).toBeNull();
  });

  it('leaves the admin page from the main navigation', async () => {
    render(<App />);
    await screen.findByRole('heading', { name: 'Admin login' }, { timeout: 5000 });
    const nav = screen.getByRole('tablist', { name: 'Main sections' });
    fireEvent.click(within(nav).getByRole('tab', { name: /Calculator/ }));
    expect(screen.getByTestId('location-query-input')).toBeTruthy();
    expect(window.location.hash).toBe('');
  });
});

describe('review service', () => {
  beforeEach(() => resetTestStore());

  it('keeps counts and queues for moderators only', async () => {
    await expect(fetchReviewCounts()).rejects.toThrow(/Unauthorized/);
    await signInWithPassword('picker@store.test', 'x');
    await expect(fetchReviewCounts()).rejects.toThrow(/Unauthorized/);
    await signInWithPassword('moderator@stockroom.test', 'x');
    expect((await fetchReviewCounts()).waiting).toBe(0);
    await signOutUser();
    await expect(fetchModerationQueue()).rejects.toThrow(/Unauthorized/);
  });

  it('clears old flags when a flagged report is approved again', async () => {
    const { report } = await submitLocationCorrection({ voiced_location: '62AB', found_location: '62BA' }, 'client-hash-1');
    for (const c of ['flagger-1', 'flagger-2', 'flagger-3']) await flagReport(report!.id, 'wrong', c);
    await signInWithPassword('admin@stockroom.test', 'x');
    expect((await fetchReviewCounts()).flagged).toBe(1);

    await updateReportStatus(report!.id, 'approved', undefined, 0);
    await flagReport(report!.id, 'wrong', 'flagger-4');
    expect(await isPublic('62AB')).toBe(true); // one new flag is not enough to hide it
  });
});
