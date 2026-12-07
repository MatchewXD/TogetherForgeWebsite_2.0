import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BarChart3,
  ChevronRight,
  Hammer,
  Lightbulb,
  Map as MapIcon,
  MessageCircleQuestion,
  Radio,
} from 'lucide-react';

import Card from '../ui/Card';
import Button from '../ui/Buttons';
import DiscordLink from '../ui/DiscordLink';
import { HAPPENING_NOW_TITLE } from '../../utils/happeningNow';

const ROW_ICONS = {
  tasks: { Icon: Hammer, className: 'text-neon-cyan' },
  idea: { Icon: Lightbulb, className: 'text-semantic-achievement' },
  poll: { Icon: BarChart3, className: 'text-neon-purple' },
  question: { Icon: MessageCircleQuestion, className: 'text-neon-purple' },
  roadmap: { Icon: MapIcon, className: 'text-semantic-success' },
};

// Same box for real rows, fallbacks and placeholders, so nothing jumps when
// the data arrives: a label line, two title lines and a meta line.
const ROW_BOX =
  'flex flex-1 items-center gap-3 min-h-[5.25rem] rounded-lg border border-cyber-border bg-cyber-bg/40 px-3 py-2.5';

function HappeningRow({ row }) {
  const { Icon, className } = ROW_ICONS[row.kind] || ROW_ICONS.tasks;
  return (
    <li className="flex flex-1">
      <Link
        to={row.to}
        data-testid={`happening-row-${row.key}`}
        data-fallback={row.fallback ? 'true' : 'false'}
        className={`${ROW_BOX} group w-full transition-colors hover:border-neon-cyan/50 hover:bg-cyber-bg/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-neon-cyan`}
      >
        <Icon className={`w-4 h-4 shrink-0 ${className}`} aria-hidden="true" />
        <span className="flex-1 min-w-0">
          <span className="block font-mono text-[0.65rem] tracking-widest uppercase text-text-muted">
            {row.label}
          </span>
          <span className="block text-sm font-medium text-text-primary leading-snug line-clamp-2 break-words group-hover:text-white">
            {row.title}
          </span>
          <span className="block text-xs text-text-muted truncate mt-0.5">
            {row.meta}
          </span>
        </span>
        <ChevronRight
          className="w-4 h-4 shrink-0 text-text-muted group-hover:text-neon-cyan transition-colors"
          aria-hidden="true"
        />
      </Link>
    </li>
  );
}

function PlaceholderRow() {
  return (
    <li className="flex flex-1" aria-hidden="true">
      <div className={`${ROW_BOX} w-full`}>
        <span className="w-4 h-4 shrink-0 rounded bg-cyber-border/70" />
        <span className="flex-1 min-w-0 space-y-1.5">
          <span className="block h-2.5 w-20 rounded bg-cyber-border/70 animate-pulse" />
          <span className="block h-3.5 w-4/5 rounded bg-cyber-border/70 animate-pulse" />
          <span className="block h-2.5 w-1/3 rounded bg-cyber-border/50 animate-pulse" />
        </span>
      </div>
    </li>
  );
}

/**
 * Home › Community Pulse › Happening now. Rows come from
 * buildHappeningNowRows (utils/happeningNow.js); the page loads the data
 * once with the Home stats and Recent Activity.
 */
const HappeningNowCard = ({ rows = [], loading = false }) => (
  <Card className="home-promo-panel lg:col-span-2 flex flex-col bg-cyber-card/80 border-neon-cyan/25">
    <div className="flex items-center gap-2 mb-3">
      <Radio className="w-4 h-4 text-neon-cyan" aria-hidden="true" />
      <h3 className="font-mono text-xs tracking-widest uppercase text-white">
        {HAPPENING_NOW_TITLE}
      </h3>
    </div>

    <ul
      className="flex flex-1 flex-col gap-2 mb-5"
      aria-busy={loading ? 'true' : 'false'}
      aria-label={HAPPENING_NOW_TITLE}
    >
      {loading
        ? [0, 1, 2].map((i) => <PlaceholderRow key={i} />)
        : rows.map((row) => <HappeningRow key={row.key} row={row} />)}
    </ul>

    <div className="flex flex-col gap-2">
      <Button className="w-full gap-2 home-hero-cta-primary" to="/get-involved">
        Join the work <ArrowRight className="w-4 h-4" />
      </Button>
      <DiscordLink variant="button" labelKey="join" className="w-full" />
    </div>
  </Card>
);

export default HappeningNowCard;
