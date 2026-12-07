/**
 * Profile "Contributions" section (Forge #495): one list of everything a
 * person did to help, newest first, filterable by type, loaded a page at a
 * time. Anchor: #contributions (All Contributors links here).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Award,
  CheckCircle2,
  Film,
  Heart,
  Image as ImageIcon,
  Lightbulb,
  MessageCircle,
} from 'lucide-react';

import Card from '../ui/Card';
import {
  CONTRIBUTION_KINDS,
  CONTRIBUTIONS_ANCHOR,
  CONTRIBUTIONS_PAGE_SIZE,
  contributionKindLabel,
  formatContributionCount,
} from '../../constants/contributions';
import { listPublicContributions } from '../../services/contributionsService';

const KIND_STYLE = {
  task: { Icon: CheckCircle2, tone: 'text-neon-purple' },
  idea: { Icon: Lightbulb, tone: 'text-neon-cyan' },
  feedback: { Icon: MessageCircle, tone: 'text-neon-green' },
  showcase: { Icon: ImageIcon, tone: 'text-neon-magenta' },
  media: { Icon: Film, tone: 'text-neon-cyan' },
  credit: { Icon: Award, tone: 'text-forge-gold' },
  support: { Icon: Heart, tone: 'text-semantic-achievement' },
};

function formatDate(value) {
  if (!value) return '';
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return '';
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function ContributionRow({ item }) {
  const { Icon, tone } = KIND_STYLE[item.kind] || KIND_STYLE.credit;
  const projectHref = item.projectSlug ? `/projects/${item.projectSlug}` : null;
  const date = formatDate(item.occurredAt);

  return (
    <li className="py-2.5 first:pt-0">
      <div className="flex items-start gap-2 min-w-0">
        <Icon className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${tone}`} aria-hidden />
        <div className="min-w-0">
          <div className="text-sm text-white truncate">
            {item.linkPath ? (
              <Link
                to={item.linkPath}
                className="hover:text-neon-cyan transition-colors"
              >
                {item.title}
              </Link>
            ) : (
              item.title
            )}
          </div>
          <div className="text-[11px] font-mono text-text-muted mt-0.5 flex flex-wrap gap-x-1.5">
            <span className={tone}>{contributionKindLabel(item.kind)}</span>
            {item.projectTitle && (
              <>
                <span aria-hidden>·</span>
                {projectHref && projectHref !== item.linkPath ? (
                  <Link to={projectHref} className="hover:text-neon-cyan">
                    {item.projectTitle}
                  </Link>
                ) : (
                  <span>{item.projectTitle}</span>
                )}
              </>
            )}
            {date && (
              <>
                <span aria-hidden>·</span>
                <span>{date}</span>
              </>
            )}
          </div>
        </div>
      </div>
    </li>
  );
}

/**
 * @param {{ userId: string, total?: number|null }} props
 */
export default function ProfileContributions({ userId, total = null }) {
  const [kind, setKind] = useState(null);
  const [items, setItems] = useState([]);
  const [nextOffset, setNextOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const requestRef = useRef(0);

  const loadPage = useCallback(
    async (offset, append) => {
      const requestId = ++requestRef.current;
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError('');
      try {
        const page = await listPublicContributions(userId, {
          kind,
          limit: CONTRIBUTIONS_PAGE_SIZE,
          offset,
        });
        if (requestId !== requestRef.current) return;
        setItems((prev) => (append ? [...prev, ...page.items] : page.items));
        setHasMore(page.hasMore);
        setNextOffset(offset + CONTRIBUTIONS_PAGE_SIZE);
      } catch (err) {
        if (requestId !== requestRef.current) return;
        console.warn('[ProfileContributions]', err?.message || err);
        setError('Could not load contributions. Try again in a moment.');
        if (!append) setItems([]);
        setHasMore(false);
      } finally {
        if (requestId === requestRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [userId, kind]
  );

  useEffect(() => {
    if (!userId) return;
    void loadPage(0, false);
  }, [userId, loadPage]);

  const chips = [{ id: null, label: 'All' }, ...CONTRIBUTION_KINDS];

  return (
    <Card
      id={CONTRIBUTIONS_ANCHOR}
      className="scroll-mt-24 bg-cyber-card border border-cyber-border border-l-2 border-l-neon-purple/50"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
        <div className="font-mono tracking-widest text-xs text-neon-purple">
          CONTRIBUTIONS
        </div>
        {total != null && (
          <div className="text-[11px] font-mono text-text-muted">
            {formatContributionCount(total)}
          </div>
        )}
      </div>

      <div
        className="flex flex-wrap gap-1.5 mb-3"
        role="group"
        aria-label="Filter contributions by type"
      >
        {chips.map((chip) => {
          const active = kind === chip.id;
          return (
            <button
              key={chip.id || 'all'}
              type="button"
              aria-pressed={active}
              onClick={() => setKind(chip.id)}
              className={`px-2.5 py-1 rounded-full text-[11px] font-mono border transition-colors ${
                active
                  ? 'border-neon-purple bg-neon-purple/15 text-white'
                  : 'border-cyber-border text-text-secondary hover:border-neon-purple/50 hover:text-white'
              }`}
            >
              {chip.label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <p className="text-text-muted text-sm">Loading contributions…</p>
      ) : error ? (
        <p className="text-text-muted text-sm">{error}</p>
      ) : items.length === 0 ? (
        <p className="text-text-muted text-sm">
          {kind ? 'Nothing of this type yet.' : 'No contributions recorded yet.'}
        </p>
      ) : (
        <>
          <ul className="task-scroll max-h-96 overflow-y-auto pr-1 divide-y divide-cyber-border">
            {items.map((item) => (
              <ContributionRow key={item.key} item={item} />
            ))}
          </ul>
          {hasMore && (
            <button
              type="button"
              onClick={() => void loadPage(nextOffset, true)}
              disabled={loadingMore}
              className="mt-3 w-full rounded-lg border border-neon-purple/40 bg-neon-purple/10 px-3 py-2 text-xs font-mono tracking-widest text-neon-purple hover:border-neon-purple disabled:opacity-60"
            >
              {loadingMore ? 'Loading…' : 'Show more'}
            </button>
          )}
        </>
      )}
    </Card>
  );
}
