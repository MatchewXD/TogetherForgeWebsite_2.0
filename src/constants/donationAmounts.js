/**
 * When a named supporter's amount may be shown publicly.
 *
 * Before this time the checkout's credit choice said "Amount stays private".
 * The "Named credit shows your name and amount" wording was committed on
 * 2026-08-17 23:13 PDT (commit 00f63aa), so named gifts made before then keep
 * their amount hidden. Anonymous gifts never show an amount.
 *
 * Keep in sync with the same timestamp in
 * supabase/sql/supabase_recent_donations_amount_privacy.sql.
 */
export const NAMED_AMOUNT_WORDING_SINCE = '2026-08-18T06:13:19Z';

const SINCE_MS = Date.parse(NAMED_AMOUNT_WORDING_SINCE);

/**
 * Whether a gift's amount may be shown next to the supporter's name.
 * @param {{ isAnonymous?: boolean, createdAt?: string|null }} gift
 */
export function canShowDonationAmount(gift) {
  if (!gift || gift.isAnonymous !== false) return false;
  const at = Date.parse(gift.createdAt || '');
  if (!Number.isFinite(at)) return false;
  return at >= SINCE_MS;
}

/**
 * Amount label for a named supporter in a public list ("$25", "$10/mo"),
 * or null when it must stay hidden.
 * @param {{ amountCents?: number|null, createdAt?: string|null, isAnonymous?: boolean, username?: string|null, isRecurring?: boolean }} item
 */
export function supporterAmountLabel(item) {
  if (!item) return null;
  const isAnon = item.isAnonymous || !item.username;
  const cents = Number(item.amountCents);
  if (isAnon || item.amountCents == null || !Number.isFinite(cents) || cents <= 0) {
    return null;
  }
  if (!canShowDonationAmount({ isAnonymous: false, createdAt: item.createdAt })) {
    return null;
  }
  const dollars = cents / 100;
  const amount = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: dollars % 1 === 0 ? 0 : 2,
  }).format(dollars);
  return item.isRecurring ? `${amount}/mo` : amount;
}
