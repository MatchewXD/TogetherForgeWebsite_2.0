/**
 * Bar chart of browser errors per hour (or per day for longer ranges),
 * shown at the top of the Moderator "Site errors" tab so a spike is
 * visible at a glance. Data: public.get_client_error_timeline (staff only).
 */

import { useState } from 'react';
import { summarizeErrorTimeline, timelineUnit } from '../../utils/errorTimeline';

function formatBucket(ms, unit) {
  const d = new Date(ms);
  return unit === 'day'
    ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    : d.toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
      });
}

function bucketText(b, unit) {
  const parts = [`${formatBucket(b.start, unit)}: ${b.errors} error${b.errors === 1 ? '' : 's'}`];
  if (b.errors > 0) parts.push(`from ${b.sessions} visitor${b.sessions === 1 ? '' : 's'}`);
  if (b.authEmail > 0) parts.push(`${b.authEmail} sign-in email failure${b.authEmail === 1 ? '' : 's'}`);
  return parts.join(', ');
}

export default function ErrorTimeline({ buckets, hours }) {
  const [active, setActive] = useState(null);
  const unit = timelineUnit(hours);
  const { errors, authEmail, peak } = summarizeErrorTimeline(buckets);
  const max = Math.max(1, ...buckets.map((b) => b.errors));
  const shown = active != null ? buckets[active] : null;

  return (
    <figure className="mb-4 rounded-xl border border-cyber-border bg-cyber-surface/60 p-4">
      <figcaption className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
        <span className="text-sm font-semibold text-white">
          Errors per {unit}
        </span>
        <span className="text-xs text-text-secondary" aria-live="polite">
          {shown
            ? bucketText(shown, unit)
            : errors === 0
              ? 'No errors in this period.'
              : `${errors} total${peak ? `, busiest ${formatBucket(peak.start, unit)} (${peak.errors})` : ''}${
                  authEmail > 0 ? ` · ${authEmail} sign-in email failures` : ''
                }`}
        </span>
      </figcaption>

      <div
        className="mt-3 flex h-24 items-end gap-[2px] border-b border-cyber-border"
        onMouseLeave={() => setActive(null)}
        aria-hidden="true"
      >
        {buckets.map((b, i) => (
          <div
            key={b.start}
            className="flex h-full flex-1 items-end"
            onMouseEnter={() => setActive(i)}
            title={bucketText(b, unit)}
          >
            <div
              data-testid="error-timeline-bar"
              className={`w-full rounded-t ${
                active === i ? 'bg-white' : 'bg-neon-cyan/80'
              }`}
              style={{ height: b.errors > 0 ? `${Math.max(4, (b.errors / max) * 100)}%` : 0 }}
            />
          </div>
        ))}
      </div>
      {buckets.length > 0 && (
        <div className="mt-1 flex justify-between text-[11px] text-text-muted" aria-hidden="true">
          <span>{formatBucket(buckets[0].start, unit)}</span>
          <span>now</span>
        </div>
      )}

      <table className="sr-only">
        <caption>Site errors per {unit}</caption>
        <thead>
          <tr>
            <th scope="col">{unit === 'day' ? 'Day' : 'Hour'}</th>
            <th scope="col">Errors</th>
            <th scope="col">Visitors</th>
            <th scope="col">Sign-in email failures</th>
          </tr>
        </thead>
        <tbody>
          {buckets
            .filter((b) => b.errors > 0 || b.authEmail > 0)
            .map((b) => (
              <tr key={b.start}>
                <td>{formatBucket(b.start, unit)}</td>
                <td>{b.errors}</td>
                <td>{b.sessions}</td>
                <td>{b.authEmail}</td>
              </tr>
            ))}
        </tbody>
      </table>
    </figure>
  );
}
