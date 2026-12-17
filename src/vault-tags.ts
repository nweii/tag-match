// Describe selection rules without presenting a sample for a fictitious note.
import { type App, Modal, SearchComponent } from 'obsidian';
import type { Config } from './config.ts';
import { type CandidatePool, type TagCount, parseOnlyTags, selectCandidates, tagKey } from './core.ts';
import { inventory } from './vault.ts';
import { listEnd, PAGE_SIZE } from './tag-list.ts';

export function settingsSelection(tags: TagCount[], config: Config): CandidatePool {
  // Keep settings editable when a synced or manually edited list is invalid.
  if (config.poolMode === 'specific') {
    try { parseOnlyTags(config.onlyTags); }
    catch { return selectCandidates(tags, [], { ...config, onlyTags: '' }); }
  }
  return selectCandidates(tags, [], config);
}

const tagCount = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'tag' : 'tags'}`;

function description(config: Config, pool: CandidatePool): string {
  const count = tagCount(pool.tags.length);
  if (config.poolMode === 'specific') {
    if (!pool.tags.length) return 'Add tags to your list to choose which ones Tag Match considers.';
    return `Tag Match considers only the ${count} you specified. This list shows tags already in your vault.`;
  }
  if (!pool.total) return 'There are no tags in this vault yet.';
  if (!pool.eligible) return 'Your exclusion rules currently exclude every vault tag.';
  if (config.poolMode === 'minimum') return `${count} ${pool.tags.length === 1 ? 'meets' : 'meet'} the minimum use count of ${config.minimumUses.toLocaleString()}.`;
  if (pool.eligible === pool.tags.length) return `Tag Match considers ${count} after exclusions. It skips tags already on the note.`;
  if (!pool.discovery) return `Tag Match considers up to ${count} per note, starting with the most used.`;
  if (!pool.frequent) return `Tag Match samples up to ${count} from across your vault. The sample varies by note.`;
  return `Tag Match considers up to ${pool.tags.length.toLocaleString()} of ${tagCount(pool.total)} per note. It combines the ${pool.frequent.toLocaleString()} most used with a sample of ${pool.discovery.toLocaleString()} that varies by note.`;
}

export function vaultTagList(tags: TagCount[], config: Config) {
  const pool = settingsSelection(tags, config);
  const specified = config.poolMode === 'specific' ? new Set(pool.tags.map(item => tagKey(item.tag))) : null;
  const inventoryRows = specified
    ? selectCandidates(tags, [], { ...config, poolMode: 'all', excludedTags: '' }).inspected
    : pool.inspected;

  const rows = inventoryRows.map(({ tag, count, status, reason }) => {
    let selection: string;
    if (specified) selection = specified.has(tagKey(tag)) ? 'On your list' : 'Outside your list';
    else if (status === 'excluded') selection = 'Excluded by rule';
    else if (config.poolMode === 'minimum') selection = status === 'included' ? 'Meets minimum' : 'Below minimum';
    else if (pool.eligible === pool.tags.length) selection = 'Included';
    else if (reason === 'frequent') selection = 'Most used';
    else selection = pool.discovery ? 'May be sampled' : 'Below cutoff';
    return { tag, count, selection };
  });
  return { summary: description(config, pool), rows };
}

export class VocabularyModal extends Modal {
  private readonly config: Config;
  constructor(app: App, config: Config) { super(app); this.config = config; }

  onOpen() {
    this.setTitle('Vault tags');
    this.contentEl.addClass('tag-match-review');
    const { summary, rows } = vaultTagList(inventory(this.app), this.config);
    this.contentEl.createEl('p', { cls: 'tag-match-note-title', text: summary });
    let query = '';
    let limit = PAGE_SIZE;
    const search = new SearchComponent(this.contentEl).setPlaceholder(`Search ${rows.length.toLocaleString()} vault ${rows.length === 1 ? 'tag' : 'tags'}`)
      .onChange(value => { query = tagKey(value); limit = PAGE_SIZE; list.scrollTop = 0; draw(); });
    search.inputEl.setAttribute('aria-label', 'Search vault tags');
    const list = this.contentEl.createDiv('tag-match-list tag-match-vocabulary');
    const table = list.createDiv({ attr: { role: 'table', 'aria-label': 'Vault tags' } });
    const addRow = (tag: string, selection: string, uses: string, header = false) => {
      const row = table.createDiv({ cls: header ? 'tag-match-vocab-row tag-match-vocab-header' : 'tag-match-vocab-row', attr: { role: 'row' } });
      const attr = { role: header ? 'columnheader' : 'cell' };
      row.createSpan({ cls: 'tag-match-vocab-tag', text: tag, attr });
      row.createSpan({ cls: 'tag-match-vocab-selection', text: selection, attr });
      row.createSpan({ cls: 'tag-match-vocab-count', text: uses, attr });
    };
    const end = list.createDiv();
    const draw = () => {
      table.empty();
      end.empty();
      const matches = rows.filter(item => tagKey(item.tag).includes(query));
      if (matches.length) addRow('Tag', 'Selection', 'Uses', true);
      for (const item of matches.slice(0, limit)) addRow(`#${item.tag}`, item.selection, item.count.toLocaleString());
      listEnd(end, matches.length, Math.min(limit, matches.length), () => { limit += PAGE_SIZE; draw(); });
    };
    draw();
  }
  onClose() { this.contentEl.empty(); }
}
