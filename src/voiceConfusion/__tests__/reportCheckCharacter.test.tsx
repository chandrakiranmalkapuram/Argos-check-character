// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { ReportSubmissionForm } from '../components/ReportSubmissionForm.tsx';
import { reportCheckCharacter, sharedCheckCharacter } from '../reportCheckCharacter.ts';

const voicedBox = () => screen.getByLabelText(/Code the headset said or heard/) as HTMLInputElement;
const foundBox = () => screen.getByLabelText(/The real shelf/) as HTMLInputElement;
const reason = (label: RegExp) => screen.getByRole('radio', { name: label }) as HTMLInputElement;

describe('reportCheckCharacter', () => {
  it('gives the store check character for a complete code', () => {
    expect(reportCheckCharacter('10ak')).toBe('NOVEMBER');
    expect(reportCheckCharacter('S2GH')).toBe('WHISKEY');
    expect(reportCheckCharacter('DPA')).toBe('VICTOR');
  });

  it('gives nothing for an empty, short, partial or long code', () => {
    expect(reportCheckCharacter('')).toBeNull();
    expect(reportCheckCharacter('10A')).toBeNull();
    expect(reportCheckCharacter('28X-')).toBeNull();
    expect(reportCheckCharacter('10AKX')).toBeNull();
  });

  it('finds a shared check character only when both match', () => {
    expect(sharedCheckCharacter('10AK', '10DD')).toBe('NOVEMBER');
    expect(sharedCheckCharacter('S2GH', '21GH')).toBeNull();
    expect(sharedCheckCharacter('10AK', '10D')).toBeNull();
  });
});

describe('Report a mix-up: check characters', () => {
  afterEach(() => cleanup());

  it('shows each code’s check character in its box', () => {
    render(<ReportSubmissionForm />);
    fireEvent.change(voicedBox(), { target: { value: 's2gh' } });
    expect(voicedBox().getAttribute('aria-describedby')).toBe('voiced-location-check');
    expect(document.getElementById('voiced-location-check')?.textContent).toBe('Check WHISKEY');
    expect(document.getElementById('found-location-check')).toBeNull();

    fireEvent.change(foundBox(), { target: { value: '21gh' } });
    expect(document.getElementById('found-location-check')?.textContent).toBe('Check GOLF');
    expect(reason(/Similar-sounding characters/).checked).toBe(true);
  });

  it('picks "Similar check-character result" when both match, and puts the earlier pick back when they stop', () => {
    render(<ReportSubmissionForm />);
    fireEvent.click(reason(/Headset misrecognition/));
    fireEvent.change(voicedBox(), { target: { value: '10AK' } });
    fireEvent.change(foundBox(), { target: { value: '10DD' } });

    expect(reason(/Similar check-character result/).checked).toBe(true);
    expect(screen.getByRole('status').textContent).toMatch(/Both codes have check character NOVEMBER/);

    fireEvent.change(foundBox(), { target: { value: '10D' } });
    expect(reason(/Headset misrecognition/).checked).toBe(true);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('keeps a reason the picker chose after the automatic pick', () => {
    render(<ReportSubmissionForm />);
    fireEvent.change(voicedBox(), { target: { value: '10AK' } });
    fireEvent.change(foundBox(), { target: { value: '10DD' } });
    fireEvent.click(reason(/Other physical/));

    fireEvent.change(foundBox(), { target: { value: '21GH' } });
    expect(reason(/Other physical/).checked).toBe(true);
  });

  it('works when the codes are filled in from the calculator', () => {
    render(<ReportSubmissionForm initialVoicedLocation="10ak" initialFoundLocation="10dd" />);
    expect(reason(/Similar check-character result/).checked).toBe(true);
  });
});
