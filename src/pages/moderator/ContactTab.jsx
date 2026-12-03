/**
 * Moderator Dashboard: Contact page messages (staff).
 * Loads its own data through contactService. Unhandled first, newest first.
 */

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import Card from '../../components/ui/Card';
import Badge from '../../components/ui/Badge';
import LoadingScreen from '../../components/ui/LoadingScreen';
import {
  listContactMessages,
  setContactMessageHandled,
  sortContactMessages,
} from '../../services/contactService';
import { formatDateTime } from './shared';

export default function ContactTab() {
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setMessages(await listContactMessages());
      setMissing(false);
    } catch (e) {
      if (e?.code === 'MISSING_TABLE') {
        setMissing(true);
        setMessages([]);
      } else {
        setError(e?.message || 'Could not load contact messages.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleHandled = async (row) => {
    setBusyId(row.id);
    setError('');
    try {
      const updated = await setContactMessageHandled(row.id, !row.handledAt);
      setMessages((prev) =>
        sortContactMessages(prev.map((m) => (m.id === row.id ? updated : m)))
      );
    } catch (e) {
      setError(e?.message || 'Could not update the message.');
    } finally {
      setBusyId(null);
    }
  };

  const openCount = messages.filter((m) => !m.handledAt).length;

  return (
    <section aria-labelledby="contact-heading">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 mb-4">
        <div>
          <h2
            id="contact-heading"
            className="text-xl sm:text-2xl font-bold text-white tracking-tight"
          >
            Contact messages
          </h2>
          <p className="text-sm text-text-secondary mt-1 max-w-xl">
            Messages from the Contact page. Each one is also emailed to
            contact@togetherforge.net; reply from there. Mark a message handled
            once it has been answered.
          </p>
          <p className="text-xs font-mono text-text-muted mt-1">
            {openCount} unhandled · {messages.length} total
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 border border-cyber-border rounded-lg px-3 py-2 text-sm text-text-secondary hover:text-white disabled:opacity-50 self-start sm:self-auto"
        >
          <RefreshCw className="w-4 h-4" aria-hidden="true" />
          Refresh
        </button>
      </div>

      {error && (
        <Card className="bg-red-400/10 border-red-400/40 mb-4">
          <p role="alert" className="text-sm text-red-100">
            {error}
          </p>
        </Card>
      )}

      {loading ? (
        <LoadingScreen variant="inline" message="Loading…" />
      ) : missing ? (
        <Card className="bg-cyber-card/80 border-amber-500/30">
          <p className="text-sm text-text-secondary leading-relaxed">
            Contact messages are not set up yet. Run{' '}
            <code className="text-neon-cyan text-xs font-mono">
              supabase/sql/supabase_contact_messages.sql
            </code>{' '}
            in Supabase, then refresh.
          </p>
        </Card>
      ) : messages.length === 0 && !error ? (
        <Card className="bg-cyber-card/80 text-sm text-text-muted">
          No contact messages yet.
        </Card>
      ) : (
        <ul className="space-y-3">
          {messages.map((row) => {
            const busy = busyId === row.id;
            return (
              <li key={row.id}>
                <Card className="bg-cyber-card/80">
                  <div className="grid gap-4 lg:grid-cols-12">
                    <div className="lg:col-span-4 space-y-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={row.handledAt ? 'default' : 'warning'}>
                          {row.handledAt ? 'Handled' : 'Unhandled'}
                        </Badge>
                        {!row.emailed && (
                          <Badge variant="default">Not emailed</Badge>
                        )}
                      </div>
                      <dl className="space-y-2 text-sm">
                        <div>
                          <dt className="text-[10px] font-mono tracking-widest uppercase text-text-muted">
                            From
                          </dt>
                          <dd className="text-text-secondary break-words">
                            {row.name}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[10px] font-mono tracking-widest uppercase text-text-muted">
                            Email
                          </dt>
                          <dd className="text-text-secondary break-all">
                            <a
                              href={`mailto:${row.email}`}
                              className="hover:text-neon-cyan hover:underline"
                            >
                              {row.email}
                            </a>
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[10px] font-mono tracking-widest uppercase text-text-muted">
                            Sent
                          </dt>
                          <dd className="text-text-secondary">
                            {formatDateTime(row.createdAt)}
                          </dd>
                        </div>
                        {row.handledAt ? (
                          <div>
                            <dt className="text-[10px] font-mono tracking-widest uppercase text-text-muted">
                              Handled
                            </dt>
                            <dd className="text-text-secondary">
                              {formatDateTime(row.handledAt)}
                            </dd>
                          </div>
                        ) : null}
                      </dl>
                    </div>
                    <div className="lg:col-span-8 min-w-0">
                      <div className="text-[10px] font-mono tracking-widest uppercase text-text-muted mb-1">
                        Message
                      </div>
                      <p className="text-sm text-text-secondary leading-relaxed whitespace-pre-wrap break-words">
                        {row.message}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-white/10 mt-4">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void toggleHandled(row)}
                      className="border border-cyber-border rounded-lg px-3 py-1.5 text-xs font-mono tracking-widest uppercase text-text-secondary hover:border-neon-cyan/40 hover:text-white disabled:opacity-50"
                    >
                      {row.handledAt ? 'Mark unhandled' : 'Mark handled'}
                    </button>
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
