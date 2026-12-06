/**
 * Rush mode (traffic spike) for staff. Auto (default) turns it on when
 * visitors online pass a threshold or jump sharply, and off once they stay
 * low for a while (Forge #467); On / Off override it. Rush mode stops the
 * per-visitor extras (heartbeat, presence, notices poll); pages, sign-up and
 * Get Involved are unaffected. Each on/off posts to the staff Discord
 * channel and is logged below.
 */
import { useCallback, useEffect, useState } from 'react';
import { Gauge, Loader2 } from 'lucide-react';
import Card from '../ui/Card';
import Button from '../ui/Buttons';
import {
  getSiteLoadSettings,
  listRushModeEvents,
  setRushAutoSettings,
  setSiteRushControl,
  setSiteSpikeMode,
} from '../../services/trafficService';
import {
  RUSH_AUTO_DEFAULTS,
  RUSH_CONTROLS,
  RUSH_CONTROL_LABELS,
  validateRushAutoSettings,
} from '../../utils/rushModeSettings';

const fmtInt = (n) => Number(n || 0).toLocaleString('en-US');

function fmtWhen(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function minutesBetween(a, b) {
  const ms = new Date(b).getTime() - new Date(a).getTime();
  return Number.isFinite(ms) ? Math.max(0, Math.round(ms / 60000)) : null;
}

const THRESHOLD_FIELDS = [
  { key: 'onVisitors', label: 'Turn on at (visitors online)', step: 1 },
  { key: 'jumpFactor', label: 'Or a jump of (x last hour, 0 = off)', step: 0.5 },
  { key: 'jumpMinVisitors', label: 'Jump needs at least (visitors)', step: 1 },
  { key: 'offVisitors', label: 'Turn off below (visitors)', step: 1 },
  { key: 'offMinutes', label: 'For (minutes)', step: 1 },
];

const RushModeCard = () => {
  const [settings, setSettings] = useState(null);
  const [events, setEvents] = useState([]);
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [missing, setMissing] = useState(false);

  const load = useCallback(async () => {
    try {
      const s = await getSiteLoadSettings();
      setSettings(s);
      setDraft(s.auto || RUSH_AUTO_DEFAULTS);
      setMissing(false);
      if (s.autoReady) {
        try {
          setEvents(await listRushModeEvents(5));
        } catch {
          /* the log is optional */
        }
      }
    } catch (e) {
      if (e?.code === 'TABLE_MISSING') setMissing(true);
      else setError(e?.message || 'Could not load rush mode.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const choose = async (mode) => {
    if (!settings || busy || mode === settings.rushControl) return;
    if (
      mode === 'on' &&
      typeof window !== 'undefined' &&
      typeof window.confirm === 'function' &&
      !window.confirm(
        'Force rush mode on? Live traffic counts become estimates until you switch back to Auto or Off.'
      )
    ) {
      return;
    }
    setBusy(true);
    setError('');
    setSaved('');
    try {
      setSettings(await setSiteRushControl(mode));
      setEvents(await listRushModeEvents(5).catch(() => events));
    } catch (e) {
      setError(e?.message || 'Could not change rush mode.');
    } finally {
      setBusy(false);
    }
  };

  // Older database (#457 only): a plain on/off switch.
  const toggleLegacy = async () => {
    if (!settings) return;
    const next = !settings.spikeMode;
    if (
      next &&
      typeof window !== 'undefined' &&
      typeof window.confirm === 'function' &&
      !window.confirm('Turn on rush mode? Live traffic counts pause until you turn it off.')
    ) {
      return;
    }
    setBusy(true);
    setError('');
    try {
      setSettings(await setSiteSpikeMode(next));
    } catch (e) {
      setError(e?.message || 'Could not change rush mode.');
    } finally {
      setBusy(false);
    }
  };

  const saveThresholds = async (e) => {
    e.preventDefault();
    const check = validateRushAutoSettings(draft || {});
    if (!check.ok) {
      setError(check.error);
      setSaved('');
      return;
    }
    setBusy(true);
    setError('');
    setSaved('');
    try {
      const s = await setRushAutoSettings(check.value);
      setSettings(s);
      setDraft(s.auto);
      setSaved('Thresholds saved.');
    } catch (err) {
      setError(err?.message || 'Could not save thresholds.');
    } finally {
      setBusy(false);
    }
  };

  if (missing) {
    return (
      <Card variant="subtle" className="!p-4">
        <p className="text-sm text-text-secondary">
          Rush mode is not set up on this project yet. Apply{' '}
          <span className="font-mono text-xs text-neon-cyan">
            supabase/sql/supabase_launch_spike.sql
          </span>{' '}
          and{' '}
          <span className="font-mono text-xs text-neon-cyan">
            supabase/sql/supabase_rush_mode_auto.sql
          </span>
          .
        </p>
      </Card>
    );
  }

  const on = Boolean(settings?.spikeMode);
  const control = settings?.rushControl || 'auto';
  const autoReady = Boolean(settings?.autoReady);

  let status = '…';
  if (settings) {
    if (!autoReady) status = on ? 'On' : 'Off';
    else if (control === 'auto') status = on ? 'On (automatic)' : 'Off (automatic)';
    else status = on ? 'On (forced)' : 'Off (forced)';
  }

  return (
    <Card variant="subtle" className={`!p-4 ${on ? 'border-amber-400/60' : ''}`}>
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Gauge className="w-4 h-4 text-neon-cyan" />
            <span className="text-[10px] font-sans font-semibold tracking-[0.18em] uppercase text-text-muted">
              Rush mode
            </span>
            <span
              className={`text-xs font-semibold ${on ? 'text-amber-300' : 'text-text-secondary'}`}
              data-testid="rush-status"
            >
              {status}
            </span>
          </div>
          <p className="text-[12px] text-text-muted max-w-xl">
            For a sudden rush of visitors. Pauses the traffic heartbeat, live
            counts and the notices poll. Pages, sign-up and Get Involved keep
            working. Open tabs pick it up within about a minute.
            {settings && !on
              ? ` Heartbeat every ${Math.round(settings.beatMs / 1000)} s right now.`
              : ''}
          </p>
          {settings && autoReady && control === 'auto' ? (
            <p className="text-[12px] text-text-muted max-w-xl mt-1">
              Auto: turns on at {fmtInt(settings.auto.onVisitors)} visitors online
              {settings.auto.jumpFactor > 0
                ? ` or a ${settings.auto.jumpFactor}x jump over the last hour (from ${fmtInt(settings.auto.jumpMinVisitors)})`
                : ''}
              , off after {settings.auto.offMinutes} minutes below{' '}
              {fmtInt(settings.auto.offVisitors)}.
              {on && settings.belowSince
                ? ` Below the off threshold since ${fmtWhen(settings.belowSince)}.`
                : ''}
            </p>
          ) : null}
          {settings && autoReady && !settings.alertsReady ? (
            <p className="text-[12px] text-amber-200 max-w-xl mt-1">
              Discord alerts are off: apply supabase_watchdog.sql and add its
              webhook (docs/MONITORING_AND_BACKUPS.md).
            </p>
          ) : null}
        </div>
        {autoReady ? (
          <div
            className="inline-flex self-start rounded-lg border border-cyber-border overflow-hidden"
            role="group"
            aria-label="Rush mode control"
          >
            {RUSH_CONTROLS.map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={control === mode}
                disabled={!settings || busy}
                onClick={() => void choose(mode)}
                className={`px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-60 ${
                  control === mode
                    ? 'bg-neon-cyan text-cyber-bg'
                    : 'bg-cyber-surface text-text-secondary hover:text-text-primary'
                }`}
              >
                {RUSH_CONTROL_LABELS[mode]}
              </button>
            ))}
          </div>
        ) : (
          <Button
            variant={on ? 'secondary' : 'primary'}
            size="sm"
            className="gap-2 self-start"
            disabled={!settings || busy}
            onClick={() => void toggleLegacy()}
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
            {on ? 'Turn off rush mode' : 'Turn on rush mode'}
          </Button>
        )}
      </div>

      {settings && autoReady && draft ? (
        <form className="mt-3 border-t border-cyber-border pt-3" onSubmit={(e) => void saveThresholds(e)}>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {THRESHOLD_FIELDS.map((f) => (
              <label key={f.key} className="text-[11px] text-text-muted flex flex-col gap-1">
                {f.label}
                <input
                  type="number"
                  min="0"
                  step={f.step}
                  value={draft[f.key] ?? ''}
                  onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
                  className="bg-cyber-bg border border-cyber-border rounded px-2 py-1 text-sm text-text-primary"
                />
              </label>
            ))}
          </div>
          <div className="flex items-center gap-3 mt-2">
            <Button type="submit" variant="secondary" size="sm" disabled={busy}>
              Save thresholds
            </Button>
            {saved ? <span className="text-xs text-semantic-success">{saved}</span> : null}
          </div>
        </form>
      ) : null}

      {autoReady && events.length > 0 ? (
        <div className="mt-3 border-t border-cyber-border pt-3">
          <p className="text-[10px] font-semibold tracking-[0.18em] uppercase text-text-muted mb-1">
            Recent rushes
          </p>
          <ul className="space-y-1 text-[12px] text-text-secondary">
            {events.map((ev) => {
              const mins = ev.endedAt ? minutesBetween(ev.startedAt, ev.endedAt) : null;
              return (
                <li key={ev.id ?? ev.startedAt}>
                  {fmtWhen(ev.startedAt)} · {ev.startedByAuto ? 'auto' : 'manual'} ·{' '}
                  {ev.endedAt ? `${mins} min` : 'still on'} · peak about{' '}
                  {fmtInt(ev.peakVisitors)} visitors
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {error ? (
        <p className="text-sm text-red-200 mt-2" role="alert">
          {error}
        </p>
      ) : null}
    </Card>
  );
};

export default RushModeCard;
