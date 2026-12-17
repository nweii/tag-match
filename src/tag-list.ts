// Utilities shared by the review results and paginated vault tag browser.
import type { CandidateInspection } from './core.ts';

export const PAGE_SIZE = 100;

export function unscoredLabel(item: CandidateInspection): string {
  if (item.status === 'excluded') return 'Excluded';
  if (item.status === 'already-present') return 'On this note';
  return 'Not scored';
}

/** Ends a list with an empty state or a control that reveals the next page. */
export function listEnd(rows: HTMLElement, total: number, shown: number, onMore: () => void) {
  if (!total) { rows.createDiv({ cls: 'tag-match-list-note', text: 'No matching tags.' }); return; }
  if (total <= shown) return;
  const next = Math.min(PAGE_SIZE, total - shown);
  const more = rows.createEl('button', { cls: 'tag-match-list-more', text: `Show ${next.toLocaleString()} more` });
  more.createSpan({ cls: 'tag-match-detail', text: ` · ${shown.toLocaleString()} of ${total.toLocaleString()} shown` });
  more.addEventListener('click', onMore);
}
