import '../styles/report.css';
import type { Check, Group, Report, Status } from '../lib/report';

/**
 * Renders the report with DOM APIs and textContent only.
 * Titles, URLs and descriptions come from third-party pages, so they are never inserted as HTML.
 */

const GROUPS: Record<Group, string> = {
  basics: 'Page basics',
  hreflang: 'Hreflang',
  'return-links': 'Language versions',
  social: 'Social sharing',
};

const ICONS: Record<Status, string> = { pass: '✓', warn: '!', fail: '✕', info: 'i' };
const COUNT_LABELS: Record<Status, (n: number) => string> = {
  fail: (n) => `${n} problem${n === 1 ? '' : 's'}`,
  warn: (n) => `${n} warning${n === 1 ? '' : 's'}`,
  pass: (n) => `${n} passed`,
  info: (n) => `${n} note${n === 1 ? '' : 's'}`,
};
const LABELS: Record<Status, string> = { pass: 'Passed', warn: 'Warning', fail: 'Problem', info: 'Note' };

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { className?: string } = {},
  ...children: (Node | string | null | undefined)[]
): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props);
  for (const child of children) if (child != null) node.append(child);
  return node;
}

export function renderLoading(container: HTMLElement) {
  container.hidden = false;
  container.replaceChildren(
    el('div', { className: 'card loading' }, el('span', { className: 'spinner' }), 'Loading the page and its language versions…'),
  );
}

export function renderError(container: HTMLElement, message: string) {
  container.hidden = false;
  container.replaceChildren(el('div', { className: 'card error-card' }, el('strong', {}, 'Could not check this page. '), message));
}

export function renderReport(container: HTMLElement, report: Report) {
  container.hidden = false;
  const heading = el('h2', { id: 'report-heading', tabIndex: -1 }, 'Results');
  container.replaceChildren(
    heading,
    summary(report),
    ...(Object.keys(GROUPS) as Group[])
      .map((group) => groupSection(group, report.checks.filter((c) => c.group === group)))
      .filter((section): section is HTMLElement => section !== null),
    ...[alternatesTable(report)].filter((section): section is HTMLElement => section !== null),
  );
  heading.focus({ preventScroll: false });
}

function summary(report: Report): HTMLElement {
  const tone = report.score >= 90 ? 'pass' : report.score >= 60 ? 'warn' : 'fail';
  const copy = el('button', { type: 'button', className: 'link-button' }, 'Copy link to this report');
  copy.addEventListener('click', async () => {
    await navigator.clipboard?.writeText(location.href).catch(() => undefined);
    copy.textContent = 'Link copied';
  });

  return el(
    'div',
    { className: 'card summary' },
    el('div', { className: `score ${tone}`, ariaLabel: `Score ${report.score} out of 100` }, String(report.score)),
    el(
      'div',
      { className: 'summary-text' },
      el('p', { className: 'checked-url' }, el('a', { href: report.finalUrl, rel: 'noopener nofollow', target: '_blank' }, report.finalUrl)),
      el(
        'p',
        { className: 'counts' },
        ...(['fail', 'warn', 'pass'] as Status[]).map((s) =>
          el('span', { className: `count ${s}` }, COUNT_LABELS[s](report.counts[s])),
        ),
      ),
      copy,
    ),
  );
}

function groupSection(group: Group, checks: Check[]): HTMLElement | null {
  if (!checks.length) return null;
  const order: Status[] = ['fail', 'warn', 'info', 'pass'];
  const sorted = [...checks].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
  return el('section', { className: 'card group' }, el('h3', {}, GROUPS[group]), el('ul', { className: 'checks' }, ...sorted.map(checkItem)));
}

function checkItem(check: Check): HTMLElement {
  return el(
    'li',
    { className: `check ${check.status}` },
    el('span', { className: 'icon', ariaHidden: 'true' }, ICONS[check.status]),
    el(
      'div',
      {},
      el('span', { className: 'visually-hidden' }, `${LABELS[check.status]}: `),
      el('p', { className: 'check-title' }, check.title),
      check.detail ? el('pre', { className: 'detail' }, check.detail) : null,
      check.fix && check.status !== 'pass' ? el('p', { className: 'fix' }, el('strong', {}, 'How to fix: '), check.fix) : null,
    ),
  );
}

function alternatesTable(report: Report): HTMLElement | null {
  if (!report.alternates.length) return null;
  const rows = report.alternates.map((a) => {
    const ok = a.status === 200 && a.returnsLink !== false;
    return el(
      'tr',
      {},
      el('td', {}, el('code', {}, a.hreflang)),
      el('td', { className: 'url-cell' }, a.url ? el('a', { href: a.url, rel: 'noopener nofollow', target: '_blank' }, a.url) : '—'),
      el('td', {}, a.status ? `HTTP ${a.status}` : a.error ?? '—'),
      el('td', {}, a.lang ?? '—'),
      el('td', { className: ok ? 'ok' : 'bad' }, a.returnsLink === undefined ? '—' : a.returnsLink ? 'Yes' : 'No'),
    );
  });
  return el(
    'section',
    { className: 'card group' },
    el('h3', {}, 'Language versions found'),
    el(
      'div',
      { className: 'table-scroll' },
      el(
        'table',
        {},
        el('thead', {}, el('tr', {}, ...['hreflang', 'URL', 'Status', 'html lang', 'Links back'].map((h) => el('th', { scope: 'col' }, h)))),
        el('tbody', {}, ...rows),
      ),
    ),
  );
}
