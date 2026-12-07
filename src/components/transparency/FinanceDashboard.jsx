/**
 * Studio Support finances on the Transparency Hub.
 *
 * Two clear layers:
 *  1. Community support - the people backing the studio (totals, supporters,
 *     monthly supporters, most recent supporters)
 *  2. History & use - lifetime inflows, published spend, categories, trend
 */

import { Component } from 'react';
import { Link } from 'react-router-dom';
import {
  Users,
  Repeat,
  Heart,
  TrendingUp,
  ArrowDownCircle,
  ArrowUpCircle,
  ArrowRight,
  Sparkles,
} from 'lucide-react';

import Card from '../ui/Card';
import Badge from '../ui/Badge';
import HudProgressBar from '../ui/dashboard/HudProgressBar';
import SparkLine from '../ui/dashboard/SparkLine';
import LoadingScreen from '../ui/LoadingScreen';
import { STUDIO_EXPENSE_CATEGORIES } from '../../constants/studioExpenses';
import { areDonationsEnabled } from '../../constants/donationsEnabled';
import { sumStudioExpenses } from '../../services/studioExpensesService';
import {
  formatTimeAgo,
  formatUsdFromCents,
} from '../../services/donationsService';

/** How many recent supporters the summary shows (full list on /donate). */
export const RECENT_SUPPORTERS_SHOWN = 6;

export const TAX_RESERVE_SENTENCE =
  'A share of net support is set aside for taxes and legal obligations.';

function RecentSupporterRow({ item }) {
  const named = !item.isAnonymous && Boolean(item.username);
  const name = named ? item.label || item.username : 'Anonymous supporter';
  return (
    <li className="flex items-center justify-between gap-3 py-2.5">
      <div className="flex items-center gap-2 min-w-0">
        {item.isRecurring ? (
          <Repeat className="w-3.5 h-3.5 text-neon-purple shrink-0" aria-hidden />
        ) : (
          <Heart className="w-3.5 h-3.5 text-neon-cyan shrink-0" aria-hidden />
        )}
        <span
          className={`text-sm truncate ${named ? 'font-semibold text-white' : 'text-text-secondary'}`}
          title={name}
        >
          {name}
        </span>
        {item.isRecurring ? (
          <span className="shrink-0 text-[9px] font-mono tracking-widest uppercase text-neon-purple">
            Monthly
          </span>
        ) : null}
      </div>
      <div className="flex items-baseline gap-3 shrink-0">
        {named && Number(item.amountCents) > 0 ? (
          <span className="text-sm font-semibold tabular-nums text-neon-cyan">
            {formatUsdFromCents(item.amountCents)}
          </span>
        ) : null}
        <span className="text-[11px] font-mono text-text-muted">
          {formatTimeAgo(item.createdAt)}
        </span>
      </div>
    </li>
  );
}

function CommunitySupport({
  grossCents,
  paymentCount,
  supporterCount,
  monthlyCount,
  mrrCents,
  items,
  donationsEnabled,
}) {
  const hasSupport = grossCents > 0 || items.length > 0;
  const recent = items.slice(0, RECENT_SUPPORTERS_SHOWN);
  const hasPeopleCount = Number.isFinite(supporterCount);
  const peopleValue = hasPeopleCount ? supporterCount : paymentCount;

  return (
    <section aria-labelledby="community-support-heading" className="space-y-4">
      <div>
        <div className="text-[10px] font-sans font-semibold tracking-[0.18em] uppercase text-neon-cyan mb-1">
          Community support
        </div>
        <h3
          id="community-support-heading"
          className="text-xl sm:text-2xl font-bold text-white"
        >
          The people backing the studio
        </h3>
      </div>

      {!hasSupport ? (
        <Card variant="subtle" className="!p-6 text-center">
          <Sparkles className="w-7 h-7 text-neon-cyan/50 mx-auto mb-3" />
          <p className="text-white font-medium mb-1">
            {donationsEnabled
              ? 'No studio support yet'
              : 'Studio support has not opened yet'}
          </p>
          <p className="text-sm text-text-secondary max-w-md mx-auto">
            {donationsEnabled
              ? 'The first supporters will show here, along with how much has been raised.'
              : 'When it opens, the total raised and the people backing the studio will show here.'}
          </p>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Card variant="subtle" className="!p-4">
              <div className="flex items-center gap-2 text-text-muted mb-1.5">
                <ArrowDownCircle className="w-3.5 h-3.5 text-neon-cyan" />
                <span className="text-[10px] font-sans font-semibold tracking-widest uppercase">
                  Total raised
                </span>
              </div>
              <div className="text-2xl font-bold text-white tabular-nums">
                {formatMoney(grossCents / 100)}
              </div>
              <p className="text-[11px] text-text-muted mt-1">
                All-time studio support
              </p>
            </Card>
            <Card variant="subtle" className="!p-4">
              <div className="flex items-center gap-2 text-text-muted mb-1.5">
                <Users className="w-3.5 h-3.5 text-neon-cyan" />
                <span className="text-[10px] font-sans font-semibold tracking-widest uppercase">
                  {hasPeopleCount ? 'Supporters' : 'Contributions'}
                </span>
              </div>
              <div className="text-2xl font-bold text-white tabular-nums">
                {peopleValue}
              </div>
              <p className="text-[11px] text-text-muted mt-1">
                {hasPeopleCount
                  ? 'People who have backed the studio'
                  : 'Support payments received'}
              </p>
            </Card>
            <Card variant="subtle" className="!p-4">
              <div className="flex items-center gap-2 text-text-muted mb-1.5">
                <Repeat className="w-3.5 h-3.5 text-neon-purple" />
                <span className="text-[10px] font-sans font-semibold tracking-widest uppercase">
                  Monthly supporters
                </span>
              </div>
              <div className="text-2xl font-bold text-white tabular-nums">
                {monthlyCount}
              </div>
              <p className="text-[11px] text-text-muted mt-1">
                {mrrCents > 0
                  ? `${formatMoney(mrrCents / 100)}/mo recurring`
                  : 'Recurring monthly support'}
              </p>
            </Card>
          </div>

          <Card className="!p-5 sm:!p-6">
            <h4 className="text-base font-semibold text-white mb-1">
              Most recent supporters
            </h4>
            <p className="text-xs text-text-muted mb-3">
              Named supporters opted in to public credit. Everyone else shows
              as Anonymous supporter.
            </p>
            {recent.length ? (
              <ul className="divide-y divide-cyber-border border-y border-cyber-border">
                {recent.map((item, i) => (
                  <RecentSupporterRow
                    key={`${item.createdAt || 't'}-${item.username || 'anon'}-${i}`}
                    item={item}
                  />
                ))}
              </ul>
            ) : (
              <p className="text-sm text-text-muted">
                Recent supporters will appear here as payments settle.
              </p>
            )}
            <Link
              to="/donate"
              className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-neon-cyan hover:text-white"
            >
              See everyone on the Support page
              <ArrowRight className="w-4 h-4" />
            </Link>
          </Card>

          {!donationsEnabled ? (
            <p className="text-xs text-text-muted">
              New studio support is paused right now. Past support stays
              listed here.
            </p>
          ) : null}
        </>
      )}

      <p className="text-sm text-text-secondary">{TAX_RESERVE_SENTENCE}</p>
    </section>
  );
}

function formatMoney(n, opts = {}) {
  try {
    const amount = Number(n);
    const safe = Number.isFinite(amount) ? amount : 0;
    const showCents = Boolean(opts && opts.cents);
    const minDigits = showCents && safe > 0 && safe < 1 ? 2 : 0;
    const maxDigits = showCents ? 2 : 0;
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: maxDigits,
      minimumFractionDigits: Math.min(minDigits, maxDigits),
    }).format(safe);
  } catch {
    return '$0';
  }
}

function buildMonthlyInflow(items) {
  try {
    const list = Array.isArray(items) ? items : [];
    const map = new Map();
    for (let i = 0; i < list.length; i += 1) {
      const item = list[i];
      if (!item || !item.createdAt || item.amountCents == null) continue;
      const cents = Number(item.amountCents);
      if (!Number.isFinite(cents) || cents <= 0) continue;
      const d = new Date(item.createdAt);
      if (Number.isNaN(d.getTime())) continue;
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      map.set(key, (map.get(key) || 0) + cents);
    }
    if (map.size === 0) return [];
    return [...map.keys()]
      .sort()
      .slice(-6)
      .map((k) => (map.get(k) || 0) / 100);
  } catch {
    return [];
  }
}

function formatExpenseUsd(cents) {
  const amount = (Number(cents) || 0) / 100;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return '$0.00';
  }
}

function formatExpenseDate(iso) {
  if (!iso) return '';
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function FinanceDashboardView({
  summary,
  recentItems,
  expenses = [],
  loading = false,
  supporterCount = null,
  monthlyInflow = null,
  donationsEnabled = areDonationsEnabled(),
}) {
  const data =
    summary && typeof summary === 'object' && !Array.isArray(summary)
      ? summary
      : {};
  const items = Array.isArray(recentItems) ? recentItems : [];

  const grossCents = Number(data.studioTotalCents) || 0;
  const paymentCount = Number(data.studioPaymentCount) || 0;
  const mrrCents = Number(data.studioMrrCents) || 0;
  const monthlyCount = Number(data.studioSubscriberCount) || 0;
  const source = typeof data.source === 'string' ? data.source : 'empty';

  const expenseRows = Array.isArray(expenses) ? expenses : [];
  const { totalCents: spentCents, byCategory } = sumStudioExpenses(expenseRows);

  const gross = grossCents / 100;
  // Server monthly totals include anonymous gifts; the recent list only
  // carries named amounts, so it is a fallback until that RPC is deployed.
  const inflowTrend =
    Array.isArray(monthlyInflow) && monthlyInflow.length > 0
      ? monthlyInflow
      : buildMonthlyInflow(items);
  const hasSpendHistory = spentCents > 0;

  if (loading) {
    return (
      <div className="tf-finance-dash">
        <LoadingScreen variant="section" message="Loading financials..." />
      </div>
    );
  }

  return (
    <div className="tf-finance-dash space-y-8">
      <CommunitySupport
        grossCents={grossCents}
        paymentCount={paymentCount}
        supporterCount={supporterCount}
        monthlyCount={monthlyCount}
        mrrCents={mrrCents}
        items={items}
        donationsEnabled={donationsEnabled}
      />

      {/* History & use */}
      <section aria-labelledby="finance-history-heading" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
          <div>
            <div className="text-[10px] font-sans font-semibold tracking-[0.18em] uppercase text-neon-purple mb-1">
              History and use
            </div>
            <h3
              id="finance-history-heading"
              className="text-xl sm:text-2xl font-bold text-white"
            >
              What has come in and where it went
            </h3>
            <p className="text-sm text-text-secondary mt-1 max-w-2xl">
              Lifetime studio support (Stripe) and published Together Forge LLC
              expenses from Relay Operating. This is a published expense report,
              not a bank feed. Stripe payouts, tax withholding transfers,
              refunds, and Runway/Ko-fi are not listed here.
            </p>
          </div>
          <Badge variant="default" className="self-start sm:self-auto">
            Lifetime
          </Badge>
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <Card variant="subtle" className="!p-5">
            <div className="flex items-center gap-2 text-text-muted mb-2">
              <ArrowDownCircle className="w-4 h-4 text-neon-cyan" />
              <span className="text-[10px] font-sans font-semibold tracking-widest uppercase">
                Total received
              </span>
            </div>
            <div className="text-3xl font-bold text-white tabular-nums">
              {formatMoney(gross)}
            </div>
            <p className="text-xs text-text-muted mt-2">
              All-time studio support (gross) · {paymentCount} payment
              {paymentCount === 1 ? '' : 's'}
            </p>
          </Card>

          <Card variant="subtle" className="!p-5">
            <div className="flex items-center gap-2 text-text-muted mb-2">
              <ArrowUpCircle className="w-4 h-4 text-neon-purple" />
              <span className="text-[10px] font-sans font-semibold tracking-widest uppercase">
                Total spent
              </span>
            </div>
            <div className="text-3xl font-bold text-white tabular-nums">
              {formatExpenseUsd(spentCents)}
            </div>
            <p className="text-xs text-text-muted mt-2">
              {hasSpendHistory
                ? 'Published LLC operating expenses to date'
                : 'No published spending yet. $0 until the first expense is published.'}
            </p>
          </Card>
        </div>

        <div className="grid lg:grid-cols-5 gap-4">
          <Card className="lg:col-span-3 !p-5 sm:!p-6">
            <div className="mb-5">
              <div className="text-[10px] font-sans font-semibold tracking-widest uppercase text-neon-purple mb-1">
                Spend by category
              </div>
              <h4 className="text-lg font-semibold text-white">
                Where money has gone
              </h4>
              <p className="text-sm text-text-secondary mt-1">
                {hasSpendHistory
                  ? 'Breakdown of published Relay Operating expenses.'
                  : 'Categories stay at $0 until the first expense is published.'}
              </p>
            </div>

            <div className="space-y-5">
              {STUDIO_EXPENSE_CATEGORIES.map((row) => {
                const catCents = byCategory[row.key] || 0;
                const pct =
                  spentCents > 0 ? (catCents / spentCents) * 100 : 0;
                return (
                  <HudProgressBar
                    key={row.key}
                    label={row.label}
                    pct={pct}
                    valueLabel={formatExpenseUsd(catCents)}
                    desc={row.desc}
                    tone={row.tone}
                  />
                );
              })}
            </div>
          </Card>

          <Card className="lg:col-span-2 !p-5 sm:!p-6 flex flex-col">
            <div className="flex items-center gap-2 mb-1">
              <TrendingUp className="w-4 h-4 text-neon-cyan" />
              <span className="text-[10px] font-sans font-semibold tracking-widest uppercase text-text-muted">
                Support over time
              </span>
            </div>
            <h4 className="text-base font-semibold text-white mb-1">
              Money in
            </h4>
            <p className="text-xs text-text-muted mb-4">
              Monthly studio support (Stripe). Spend is listed as published
              expenses, not imported from the bank.
            </p>
            <div className="flex-1 min-h-[6rem] flex items-center">
              <SparkLine values={inflowTrend} height={110} />
            </div>
          </Card>
        </div>

        <Card className="!p-5 sm:!p-6">
          <div className="mb-4">
            <div className="text-[10px] font-sans font-semibold tracking-widest uppercase text-neon-purple mb-1">
              Published expenses
            </div>
            <h4 className="text-lg font-semibold text-white">
              Relay Operating (Together Forge LLC)
            </h4>
            <p className="text-sm text-text-secondary mt-1">
              Each row is a staff-published operating expense. Totals above are
              the sum of these rows.
            </p>
          </div>
          {hasSpendHistory ? (
            <ul className="divide-y divide-cyber-border border-y border-cyber-border">
              {expenseRows.map((row) => (
                <li key={row.id} className="py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <span className="text-sm font-semibold text-white">
                          {row.vendor}
                        </span>
                        <span className="text-[10px] font-mono tracking-widest uppercase text-text-muted">
                          {row.category}
                        </span>
                        <time
                          dateTime={row.date}
                          className="text-xs font-mono text-text-muted"
                        >
                          {formatExpenseDate(row.date)}
                        </time>
                      </div>
                      <p className="text-sm text-text-secondary mt-1 leading-relaxed">
                        {row.description}
                      </p>
                    </div>
                    <span className="text-sm font-semibold tabular-nums text-white shrink-0">
                      {formatExpenseUsd(row.amountCents)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-text-muted">
              No published expenses yet. $0 is correct until the first LLC
              operating expense is added.
            </p>
          )}
        </Card>
      </section>

      <div className="text-xs text-text-muted">
        <p className="leading-relaxed">
          {source === 'supabase'
            ? 'Studio totals reflect completed support payments.'
            : source === 'local'
              ? 'Totals reflect recent activity recorded on this device. Public totals update as payments settle.'
              : 'No studio support has been recorded yet. Numbers stay at zero until the first contribution.'}{' '}
          Personal runway funding is tracked separately on{' '}
          <Link to="/support-runway" className="text-neon-cyan hover:underline">
            Runway Support
          </Link>
          .
        </p>
      </div>
    </div>
  );
}

/** Catch render failures so Transparency never white-screens. */
class FinanceDashboard extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, info) {
    console.error('[FinanceDashboard]', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <Card variant="subtle" className="!p-6">
          <p className="text-sm text-text-secondary">
            Financial totals could not be displayed right now. Please refresh
            the page, or visit{' '}
            <Link to="/donate" className="text-neon-cyan hover:underline">
              Support
            </Link>{' '}
            for ways to contribute.
          </p>
        </Card>
      );
    }
    return <FinanceDashboardView {...this.props} />;
  }
}

export default FinanceDashboard;
