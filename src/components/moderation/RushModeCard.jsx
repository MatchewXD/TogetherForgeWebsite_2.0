/**
 * Staff switch for rush mode (traffic spike). Turning it on stops the
 * per-visitor extras (heartbeat, presence, notices poll) within about a
 * minute; pages, sign-up and Get Involved are unaffected.
 */
import { useCallback, useEffect, useState } from 'react';
import { Gauge, Loader2 } from 'lucide-react';
import Card from '../ui/Card';
import Button from '../ui/Buttons';
import {
  getSiteLoadSettings,
  setSiteSpikeMode,
} from '../../services/trafficService';

const RushModeCard = () => {
  const [settings, setSettings] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [missing, setMissing] = useState(false);

  const load = useCallback(async () => {
    try {
      setSettings(await getSiteLoadSettings());
      setMissing(false);
    } catch (e) {
      if (e?.code === 'TABLE_MISSING') setMissing(true);
      else setError(e?.message || 'Could not load rush mode.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = async () => {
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

  if (missing) {
    return (
      <Card variant="subtle" className="!p-4">
        <p className="text-sm text-text-secondary">
          Rush mode is not set up on this project yet. Apply{' '}
          <span className="font-mono text-xs text-neon-cyan">
            supabase/sql/supabase_launch_spike.sql
          </span>
          .
        </p>
      </Card>
    );
  }

  const on = Boolean(settings?.spikeMode);
  return (
    <Card
      variant="subtle"
      className={`!p-4 ${on ? 'border-amber-400/60' : ''}`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Gauge className="w-4 h-4 text-neon-cyan" />
            <span className="text-[10px] font-sans font-semibold tracking-[0.18em] uppercase text-text-muted">
              Rush mode
            </span>
            <span
              className={`text-xs font-semibold ${on ? 'text-amber-300' : 'text-text-secondary'}`}
            >
              {settings ? (on ? 'On' : 'Off') : '…'}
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
        </div>
        <Button
          variant={on ? 'secondary' : 'primary'}
          size="sm"
          className="gap-2 self-start"
          disabled={!settings || busy}
          onClick={() => void toggle()}
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
          {on ? 'Turn off rush mode' : 'Turn on rush mode'}
        </Button>
      </div>
      {error ? (
        <p className="text-sm text-red-200 mt-2" role="alert">
          {error}
        </p>
      ) : null}
    </Card>
  );
};

export default RushModeCard;
