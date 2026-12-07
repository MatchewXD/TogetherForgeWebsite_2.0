/**
 * Home › Community Pulse › "Happening now" rows.
 *
 * Three clickable rows: open tasks, newest idea, current poll or open
 * question. A row with nothing to show (or data that wasn't loaded, e.g. in
 * rush mode or after a failed read) becomes a useful fallback link, so the
 * card never has an empty gap. Fixed copy never names a project.
 */

export const HAPPENING_NOW_TITLE = 'Happening now';

export const OPEN_WORK_PATH = '/open-work';

/** "14 tasks ready to claim" / "1 task ready to claim". */
export function openTasksLabel(count) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  return `${n.toLocaleString('en-US')} ${n === 1 ? 'task' : 'tasks'} ready to claim`;
}

function tasksRow(openTasks) {
  const n = Number(openTasks);
  if (Number.isFinite(n) && n > 0) {
    return {
      key: 'tasks',
      kind: 'tasks',
      label: 'Open tasks',
      title: openTasksLabel(n),
      meta: 'Find one that fits your skills',
      to: OPEN_WORK_PATH,
      fallback: false,
    };
  }
  return {
    key: 'tasks',
    kind: 'tasks',
    label: 'Open tasks',
    title: 'See the task boards',
    meta: 'Browse the work and what comes next',
    to: OPEN_WORK_PATH,
    fallback: true,
  };
}

function ideaRow(newestIdea, ideasLoaded) {
  if (newestIdea && newestIdea.id != null) {
    return {
      key: 'idea',
      kind: 'idea',
      label: 'Newest idea',
      title: newestIdea.title || 'Untitled idea',
      meta: newestIdea.author ? `by ${newestIdea.author}` : 'From the community',
      to: `/ideas/${encodeURIComponent(newestIdea.id)}`,
      fallback: false,
    };
  }
  // Only claim "first" when the read worked and really found no ideas.
  if (ideasLoaded) {
    return {
      key: 'idea',
      kind: 'idea',
      label: 'Newest idea',
      title: 'Share the first idea',
      meta: 'Pitch a game, a mechanic or an improvement',
      to: '/ideas/submit',
      fallback: true,
    };
  }
  return {
    key: 'idea',
    kind: 'idea',
    label: 'Ideas',
    title: 'Browse community ideas',
    meta: 'Or share one of your own',
    to: '/ideas',
    fallback: true,
  };
}

function currentRow(current) {
  if (current && current.id != null && current.kind === 'poll') {
    return {
      key: 'current',
      kind: 'poll',
      label: 'Current poll',
      title: current.title || 'Untitled poll',
      meta: 'Cast your vote',
      to: `/polls/${encodeURIComponent(current.id)}`,
      fallback: false,
    };
  }
  if (current && current.id != null && current.kind === 'question') {
    return {
      key: 'current',
      kind: 'question',
      label: 'Open question',
      title: current.title || 'Untitled question',
      meta: 'Add your answer',
      to: `/questions/${encodeURIComponent(current.id)}`,
      fallback: false,
    };
  }
  return {
    key: 'current',
    kind: 'roadmap',
    label: "What's next",
    title: 'See the roadmap',
    meta: 'Where the projects are heading',
    to: '/projects',
    fallback: true,
  };
}

/**
 * @param {{
 *   openTasks?: number|null,
 *   newestIdea?: { id: string, title: string, author: string|null }|null,
 *   ideasLoaded?: boolean,
 *   current?: { kind: 'poll'|'question', id: string, title: string }|null,
 * }} data
 * @returns {Array<{ key: string, kind: string, label: string, title: string,
 *   meta: string, to: string, fallback: boolean }>}
 */
export function buildHappeningNowRows({
  openTasks = null,
  newestIdea = null,
  ideasLoaded = false,
  current = null,
} = {}) {
  return [
    tasksRow(openTasks),
    ideaRow(newestIdea, ideasLoaded),
    currentRow(current),
  ];
}
