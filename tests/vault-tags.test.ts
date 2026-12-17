// The settings browser describes how each tag can be selected, without simulating a note.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, type Config } from '../src/config.ts';
import { VocabularyModal, vaultTagList } from '../src/vault-tags.ts';

const tags = [
  { tag: 'writing', count: 1421 }, { tag: 'admin/projects', count: 581 },
  { tag: 'research', count: 456 }, { tag: 'travel', count: 23 },
  { tag: 'reading', count: 11 }, { tag: 'art', count: 2 }, { tag: 'film', count: 1 },
];
const config: Config = { ...DEFAULTS, poolMode: 'count', poolCount: 4, mostUsedPercent: 50, excludedTags: 'admin/*' };

test('tags outside the frequent set show sampling eligibility, except explicit exclusions', () => {
  const { summary, rows } = vaultTagList(tags, config);
  assert.match(summary, /up to 4 of 7 tags per note.*2 most used.*sample of 2 that varies by note/);
  assert.deepEqual(rows.map(row => row.selection), [
    'Most used', 'Excluded by rule', 'Most used', ...Array<string>(4).fill('May be sampled'),
  ]);
  assert.deepEqual(rows.map(row => row.count), tags.map(tag => tag.count));
  assert.ok(rows.every(row => !['Sampled', 'Not scored'].includes(row.selection)));
});

test('selection labels follow all, minimum, specific, most-used-only and fully sampled settings', () => {
  const labels = (patch: Partial<Config>) => vaultTagList(tags, { ...config, ...patch }).rows.map(row => row.selection);
  assert.deepEqual(labels({ poolMode: 'all' }).slice(0, 3), ['Included', 'Excluded by rule', 'Included']);
  assert.deepEqual(labels({ poolMode: 'minimum', minimumUses: 2 }).slice(-2), ['Meets minimum', 'Below minimum']);
  assert.deepEqual(labels({ poolMode: 'specific', onlyTags: 'admin/projects, new-tag' }).slice(0, 2), ['Outside your list', 'On your list']);
  assert.deepEqual(labels({ poolMode: 'specific', onlyTags: 'two words' }), tags.map(() => 'Outside your list'));
  assert.equal(labels({ mostUsedPercent: 100 }).at(-1), 'Below cutoff');
  assert.equal(labels({ mostUsedPercent: 0 })[0], 'May be sampled');
  assert.equal(labels({ poolMode: 'auto' })[0], 'Included');
});

test('the vault table keeps uses last, paginates, searches by hashtag and resets on a new query', () => {
  const counts = Object.fromEntries(Array.from({ length: 104 }, (_, index) => ['#tag-' + index, 2000 - index]));
  const modal = new VocabularyModal({ metadataCache: { getTags: () => counts } } as never, config);
  modal.open();
  interface Element { textContent: string; placeholder?: string; change?(query: string): void; click?(): void; all(tag: string): Element[] }
  const ui = modal.contentEl as unknown as Element;
  const search = ui.all('input')[0]!;
  assert.equal(search.placeholder, 'Search 104 vault tags');
  assert.deepEqual(ui.all('span').slice(0, 6).map(el => el.textContent), ['Tag', 'Selection', 'Uses', '#tag-0', 'Most used', (2000).toLocaleString()]);
  assert.doesNotMatch(ui.textContent, /#tag-103/);
  ui.all('button')[0]!.click!();
  assert.match(ui.textContent, /#tag-103/);
  search.change!('#TAG-103');
  assert.equal(ui.all('span').length, 6);
  search.change!('nowhere');
  assert.match(ui.textContent, /No matching tags/);
  search.change!('');
  assert.doesNotMatch(ui.textContent, /#tag-103/);
  modal.close();
});
