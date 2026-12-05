/**
 * Live report updates.
 *
 * Every place that shows community evidence subscribes here and refetches when
 * reports change, so a correction appears without reloading the page:
 * - on this device, straight after a submit, confirm, flag or moderation change
 *   (service.ts calls notifyReportsChanged());
 * - on every other open device, through a Supabase Realtime subscription to
 *   voice_confusion_reports (RLS limits it to rows the visitor may read);
 * - when a backgrounded tab or phone screen becomes visible again, in case the
 *   realtime connection dropped while it was asleep.
 */

import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from './supabaseClient.ts';

export type ReportsChangedListener = () => void;

/** Collapse bursts (e.g. an insert followed by its auto-approve update) into one refetch. */
export const REPORT_CHANGE_DEBOUNCE_MS = 400;

const listeners = new Set<ReportsChangedListener>();
let channel: RealtimeChannel | null = null;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;

function emit(): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // One failing listener must not stop the others from refreshing
    }
  }
}

function scheduleEmit(): void {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    emit();
  }, REPORT_CHANGE_DEBOUNCE_MS);
}

/** Tell every open view that reports changed. Call after any successful write. */
export function notifyReportsChanged(): void {
  scheduleEmit();
}

function handleVisibility(): void {
  if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
    scheduleEmit();
  }
}

function start(): void {
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibility);
  }
  if (supabase && !channel) {
    channel = supabase
      .channel('voice-confusion-reports-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'voice_confusion_reports' }, () => scheduleEmit())
      .subscribe();
  }
}

function stop(): void {
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', handleVisibility);
  }
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  if (supabase && channel) {
    void supabase.removeChannel(channel);
  }
  channel = null;
}

/**
 * Subscribe to report changes. The realtime connection opens with the first
 * subscriber and closes with the last. Returns an unsubscribe function.
 */
export function subscribeToReportChanges(listener: ReportsChangedListener): () => void {
  listeners.add(listener);
  if (listeners.size === 1) start();
  return () => {
    if (!listeners.delete(listener)) return;
    if (listeners.size === 0) stop();
  };
}
