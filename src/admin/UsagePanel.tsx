import React, { useCallback, useEffect, useState } from 'react';
import { isSupabaseConfigured } from '../voiceConfusion/supabaseClient.ts';
import { fetchUsage, type UsageDay, type UsageSummary } from './usageSummary.ts';

// Days arrive as plain dates, so read them as UTC or they can shift by one
const formatDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });

const formatNumber = (value: number) => value.toLocaleString();

/** One bar per day. Pointing at or tapping a day shows its number; the table below lists them all. */
const DayChart: React.FC<{ title: string; unit: [one: string, many: string]; days: UsageDay[]; measure: 'devices' | 'checks' }> = ({
  title,
  unit,
  days,
  measure
}) => {
  const [pointedDay, setPointedDay] = useState<string | null>(null);
  const highest = Math.max(1, ...days.map(day => day[measure]));
  const shown = days.find(day => day.day === pointedDay) ?? days[days.length - 1];

  return (
    <figure className="usage-chart">
      <figcaption>
        <span className="usage-chart-title">{title}</span>
        <span className="usage-chart-readout">
          {formatDay(shown.day)}: <strong>{formatNumber(shown[measure])}</strong> {shown[measure] === 1 ? unit[0] : unit[1]}
        </span>
      </figcaption>
      <div className="usage-plot" aria-hidden="true" onPointerLeave={() => setPointedDay(null)}>
        <span className="usage-plot-max">{formatNumber(highest)}</span>
        {days.map(day => (
          <div
            key={day.day}
            className={`usage-day ${day.day === shown.day ? 'is-shown' : ''}`}
            onPointerEnter={() => setPointedDay(day.day)}
            onPointerDown={() => setPointedDay(day.day)}
          >
            <span className="usage-bar" style={{ height: `${(day[measure] / highest) * 100}%` }} />
          </div>
        ))}
      </div>
      <div className="usage-axis" aria-hidden="true">
        <span>{formatDay(days[0].day)}</span>
        {days.length > 1 && <span>{formatDay(days[days.length - 1].day)}</span>}
      </div>
    </figure>
  );
};

/** How many devices use the site. Admins only; the database checks. */
export const UsagePanel: React.FC = () => {
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      fetchUsage()
        .then(summary => {
          setUsage(summary);
          setError(null);
        })
        .catch(err => setError(err instanceof Error ? err.message : 'Could not load the numbers.')),
    []
  );

  useEffect(() => {
    void load();
  }, [load]);

  if (error) {
    return (
      <div className="review-empty" role="alert">
        <p>{error}</p>
        <button type="button" className="vc-btn vc-btn-secondary" onClick={() => void load()}>Try again</button>
      </div>
    );
  }
  if (!usage) return <p className="admin-hint">Loading the numbers…</p>;
  if (!usage.since || usage.days.length === 0) {
    return (
      <div className="review-empty">
        <p>Nothing counted yet. Numbers appear here once someone checks a code.</p>
      </div>
    );
  }

  const totals: [string, number][] = [
    ['Today', usage.today],
    ['Last 7 days', usage.last7],
    ['Last 30 days', usage.last30],
    [`Since ${formatDay(usage.since)}`, usage.total]
  ];

  return (
    <div className="usage">
      {!isSupabaseConfigured && <p className="admin-hint">These are made-up numbers for demo mode.</p>}
      <section aria-labelledby="usage-devices-title">
        <h2 id="usage-devices-title" className="admin-subtitle">Devices that used the site</h2>
        <dl className="usage-totals">
          {totals.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{formatNumber(value)}</dd>
            </div>
          ))}
        </dl>
      </section>

      <div className="usage-charts">
        <DayChart title="Devices each day" unit={['device', 'devices']} days={usage.days} measure="devices" />
        <DayChart title="Codes checked each day" unit={['code', 'codes']} days={usage.days} measure="checks" />
      </div>

      <details className="usage-table">
        <summary>Show every day as a table</summary>
        <table>
          <thead>
            <tr><th scope="col">Day</th><th scope="col">Devices</th><th scope="col">Codes checked</th></tr>
          </thead>
          <tbody>
            {[...usage.days].reverse().map(day => (
              <tr key={day.day}>
                <th scope="row">{formatDay(day.day)}</th>
                <td>{formatNumber(day.devices)}</td>
                <td>{formatNumber(day.checks)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>

      <p className="admin-hint">
        A shared handheld counts as one device, however many people use it. Someone who clears their browser or switches
        device counts again. Devices that turned counting off are not included.
      </p>
    </div>
  );
};
