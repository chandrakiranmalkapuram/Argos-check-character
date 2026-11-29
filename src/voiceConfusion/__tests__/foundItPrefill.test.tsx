// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { ReportSubmissionForm } from '../components/ReportSubmissionForm.tsx';
import { UnreferencedZoneLookup } from '../components/UnreferencedZoneLookup.tsx';
import { App } from '../../App.tsx';

describe('"Found it?" prefill and Voice Reference relative search', () => {
  afterEach(() => cleanup());

  it('prefills the voiced location in the report form', () => {
    render(<ReportSubmissionForm currentUser={null} initialVoicedLocation="28x-" />);
    expect(screen.getByDisplayValue('28X-')).toBeTruthy();
  });

  it('Voice Reference lookup shows "where could the item be" for 28X-', async () => {
    render(<UnreferencedZoneLookup initialCode="28X-" />);
    expect(await screen.findByRole('heading', { name: /Where could the item be/ })).toBeTruthy();
    expect(screen.getAllByText('28BX').length).toBeGreaterThan(0);
  });

  it('calculator "Found it?" opens the report form with 28X- filled in', async () => {
    render(<App />);
    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: '28x-' } });
    const btn = await screen.findByRole('button', { name: /Found it\? Report where the item really was/ }, { timeout: 3000 });
    fireEvent.click(btn);
    await waitFor(() => expect(screen.getByDisplayValue('28X-')).toBeTruthy());
  });
});
