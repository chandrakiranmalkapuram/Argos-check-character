/**
 * Counts how many devices use the site and how many codes they check.
 *
 * Sends only a random ID made by this browser and a number. Never the codes,
 * and nothing about the person. Anyone can turn it off for their device.
 * A page that is only opened is not counted, which also keeps most bots out.
 */

const DEVICE_KEY = 'check-character-device';
const OFF = 'off';
/** Checks are sent together, at most this often. */
const SEND_DELAY_MS = 30_000;

type Send = (deviceId: string, checks: number) => Promise<boolean>;

export interface UsageCounter {
  /** The device is being used today, without checking a code. */
  countVisit(): void;
  countCheck(): void;
  isOn(): boolean;
  setOn(on: boolean): void;
  subscribe(onChange: () => void): () => void;
  flush(): Promise<void>;
}

export function createUsageCounter(send: Send | null): UsageCounter {
  const listeners = new Set<() => void>();
  let checks = 0;
  let isVisitWaiting = false;
  let countedDay = '';
  let timer: ReturnType<typeof setTimeout> | undefined;

  const read = () => {
    try {
      return localStorage.getItem(DEVICE_KEY);
    } catch {
      return OFF; // Storage is blocked, so every visit would look like a new device
    }
  };

  const isOn = () => read() !== OFF;

  const deviceId = (): string | null => {
    const saved = read();
    if (saved === OFF) return null;
    if (saved) return saved;
    try {
      const id = crypto.randomUUID();
      localStorage.setItem(DEVICE_KEY, id);
      return id;
    } catch {
      return null;
    }
  };

  const flush = async () => {
    clearTimeout(timer);
    timer = undefined;
    if (!send || (!checks && !isVisitWaiting)) return;
    const id = deviceId();
    const sending = checks;
    checks = 0;
    isVisitWaiting = false;
    if (!id) return;
    const isSaved = await send(id, sending).catch(() => false);
    // Goes out with the next thing counted
    if (!isSaved) {
      checks += sending;
      isVisitWaiting = true;
    }
  };

  const schedule = () => {
    timer ??= setTimeout(() => void flush(), SEND_DELAY_MS);
  };

  return {
    countVisit() {
      const today = new Date().toDateString();
      if (!send || !isOn() || countedDay === today) return;
      countedDay = today;
      isVisitWaiting = true;
      schedule();
    },
    countCheck() {
      if (!send || !isOn()) return;
      checks += 1;
      schedule();
    },
    isOn,
    setOn(on) {
      checks = 0;
      isVisitWaiting = false;
      countedDay = '';
      try {
        // Turning it off also forgets the ID
        if (on) localStorage.removeItem(DEVICE_KEY);
        else localStorage.setItem(DEVICE_KEY, OFF);
      } catch {
        // Storage is blocked, so nothing is counted anyway
      }
      listeners.forEach(listener => listener());
    },
    subscribe(onChange) {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    flush
  };
}

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;

const sendToDatabase: Send = async (deviceId, checks) => {
  const response = await fetch(`${url}/rest/v1/rpc/record_usage`, {
    method: 'POST',
    headers: { apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_device: deviceId, p_checks: checks }),
    keepalive: true // still arrives if the page is being closed
  });
  return response.ok;
};

// Only the published site counts: not local development, tests or automated browsers
const isLive = import.meta.env.PROD && Boolean(url && key) && !navigator.webdriver;

export const usage = createUsageCounter(isLive ? sendToDatabase : null);

if (isLive) {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void usage.flush();
  });
}
