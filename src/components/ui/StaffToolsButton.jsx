import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { Lock, X } from 'lucide-react';

/**
 * The one way staff reach tools from a public page.
 *
 * Site rule: staff tools never render inline on public pages. Staff see each
 * page exactly as visitors do; the only difference is this small, gold,
 * clearly labelled "Staff" button. Visitors never see it (it renders nothing
 * unless `visible` is true, so the page layout is unchanged for them).
 *
 * Three modes:
 * - children: the button opens a staff-only drawer holding the tools.
 * - to:       the button is a link to a tool page (e.g. a Moderator tab).
 * - onClick:  the button runs an action (e.g. opens an existing form modal).
 *
 * `visible` defaults to false so a missing staff check fails closed.
 */

const PILL_CLASS =
  'inline-flex items-center gap-1.5 rounded-full border border-semantic-achievement/50 bg-semantic-achievement/[0.08] px-2.5 py-1 text-[11px] font-mono tracking-wide text-semantic-achievement hover:bg-semantic-achievement/15 hover:border-semantic-achievement/70 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-semantic-achievement/70 [text-shadow:none]';

/** Visible text: "Staff tools" by default, "Staff · <label>" otherwise. */
function staffToolsButtonText(label) {
  const clean = String(label || '').trim();
  return clean ? `Staff · ${clean}` : 'Staff tools';
}

function otherModalOpen(ownPanel) {
  if (typeof document === 'undefined') return false;
  const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
  return [...dialogs].some((el) => el !== ownPanel && !ownPanel?.contains(el));
}

function StaffToolsDrawer({ title, onClose, children }) {
  const titleId = useId();
  const panelRef = useRef(null);
  const closeRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const returnTo = document.activeElement;
    const t = window.setTimeout(() => {
      closeRef.current?.focus?.({ preventScroll: true });
    }, 0);
    return () => {
      window.clearTimeout(t);
      if (returnTo && typeof returnTo.focus === 'function') {
        try {
          returnTo.focus({ preventScroll: true });
        } catch {
          /* ignore */
        }
      }
    };
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      // A form modal opened from inside the drawer handles its own Escape.
      if (otherModalOpen(panelRef.current)) return;
      e.stopPropagation();
      onCloseRef.current?.();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const node = (
    <>
      <button
        type="button"
        className="fixed inset-0 z-[180] bg-black/50"
        aria-label="Close staff tools"
        onClick={() => onClose?.()}
        tabIndex={-1}
      />
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="fixed top-0 right-0 bottom-0 z-[190] w-full max-w-xl flex flex-col border-l border-semantic-achievement/45 bg-cyber-card shadow-[-12px_0_40px_rgba(0,0,0,0.45)]"
        style={{ maxWidth: 'min(100vw, 40rem)' }}
      >
        <div className="shrink-0 flex items-start gap-3 border-b border-cyber-border bg-cyber-surface/90 px-4 sm:px-5 py-3.5">
          <div className="min-w-0 flex-1">
            <p className="inline-flex items-center gap-1.5 text-[10px] font-mono tracking-[0.16em] uppercase text-semantic-achievement mb-0.5">
              <Lock className="w-3 h-3" aria-hidden />
              Staff only
            </p>
            <h2
              id={titleId}
              className="text-lg sm:text-xl font-semibold text-white leading-snug"
            >
              {title}
            </h2>
            <p className="text-xs text-text-muted mt-0.5">
              Visitors never see these tools.
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={() => onClose?.()}
            className="shrink-0 rounded-lg p-2 text-text-muted hover:text-white hover:bg-white/5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-semantic-achievement/70"
            aria-label="Close staff tools"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="task-scroll flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-5 py-4 sm:py-5">
          {children}
        </div>
      </aside>
    </>
  );

  if (typeof document === 'undefined') return node;
  return createPortal(node, document.body);
}

const StaffToolsButton = ({
  visible = false,
  label = '',
  title = 'Staff tools',
  to = null,
  onClick = null,
  disabled = false,
  className = '',
  children = null,
}) => {
  const [open, setOpen] = useState(false);

  if (!visible) return null;

  const text = staffToolsButtonText(label);
  const content = (
    <>
      <Lock className="w-3 h-3 shrink-0" aria-hidden />
      <span>{text}</span>
      <span className="sr-only"> (only staff see this)</span>
    </>
  );
  const pillClass = `${PILL_CLASS} ${className}`.trim();

  if (to) {
    return (
      <Link to={to} className={pillClass} title="Only staff see this">
        {content}
      </Link>
    );
  }

  return (
    <>
      <button
        type="button"
        className={`${pillClass} disabled:opacity-50 disabled:cursor-not-allowed`}
        title="Only staff see this"
        disabled={disabled}
        aria-haspopup={children ? 'dialog' : undefined}
        aria-expanded={children ? open : undefined}
        onClick={() => {
          if (children) setOpen(true);
          else onClick?.();
        }}
      >
        {content}
      </button>
      {children && open ? (
        <StaffToolsDrawer title={title} onClose={() => setOpen(false)}>
          {children}
        </StaffToolsDrawer>
      ) : null}
    </>
  );
};

export default StaffToolsButton;
