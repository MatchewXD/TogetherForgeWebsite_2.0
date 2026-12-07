/**
 * "Spread the word" share buttons: native share sheet where the browser has
 * one (navigator.share, mostly phones), and a copy-link button everywhere.
 * Extra actions (Subscribe, Follow, Join) can be passed as children: they join
 * the same row. Phones get 2 equal columns; tablet and up put every action in
 * one row of equal-width buttons across the available width.
 */

import { useEffect, useRef, useState } from 'react';
import { Check, Link2, Share2 } from 'lucide-react';

import Button from '../ui/Buttons';

const SHARE_TITLE = 'Together Forge';
const SHARE_TEXT =
  'Together Forge is a community-supported indie game studio. Come help make games with us.';

/** Home page of the site the visitor is on (works on staging and preview too). */
function siteHomeUrl() {
  if (typeof window === 'undefined' || !window.location?.origin) {
    return 'https://togetherforge.net/';
  }
  return `${window.location.origin}/`;
}

/** Class for each action in the row so all buttons fill equal cells. */
export const SHARE_ACTION_CLASS = 'w-full h-full gap-2 text-center';

const ShareSiteButtons = ({ className = '', children = null }) => {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const resetTimer = useRef(null);
  const canNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  useEffect(() => () => window.clearTimeout(resetTimer.current), []);

  const copyLink = async () => {
    const url = siteHomeUrl();
    try {
      await navigator.clipboard.writeText(url);
      setCopyFailed(false);
      setCopied(true);
      window.clearTimeout(resetTimer.current);
      resetTimer.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      setCopyFailed(true);
    }
  };

  const nativeShare = async () => {
    try {
      await navigator.share({
        title: SHARE_TITLE,
        text: SHARE_TEXT,
        url: siteHomeUrl(),
      });
    } catch {
      /* user closed the share sheet */
    }
  };

  return (
    <div className={className}>
      <div
        className="grid grid-cols-2 gap-3 md:grid-flow-col md:auto-cols-fr md:grid-cols-none"
        data-testid="share-actions"
      >
        {canNativeShare ? (
          <Button type="button" className={SHARE_ACTION_CLASS} onClick={nativeShare}>
            <Share2 className="w-4 h-4 shrink-0" aria-hidden />
            Share Together Forge
          </Button>
        ) : null}
        <Button
          type="button"
          variant={canNativeShare ? 'secondary' : 'primary'}
          className={SHARE_ACTION_CLASS}
          onClick={copyLink}
        >
          {copied ? (
            <Check className="w-4 h-4 shrink-0" aria-hidden />
          ) : (
            <Link2 className="w-4 h-4 shrink-0" aria-hidden />
          )}
          {copied ? 'Link copied' : 'Copy link to Together Forge'}
        </Button>
        {children}
      </div>
      <span className="sr-only" aria-live="polite">
        {copied ? 'Link copied to clipboard' : ''}
      </span>
      {copyFailed ? (
        <p className="mt-3 text-center text-sm text-text-muted">
          Could not copy automatically. The link is{' '}
          <span className="text-text-secondary select-all">{siteHomeUrl()}</span>
        </p>
      ) : null}
    </div>
  );
};

export default ShareSiteButtons;
