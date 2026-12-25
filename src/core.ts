// Selects eligible tags and constructs independent tag judgments with explicit coverage.
import { type Config, modelIdError, record } from './config.ts';
import { decisionRequest, type EvaluationRequest, type TagQuestion } from './decision-protocol.ts';
import { resolveProvider } from './provider.ts';

export interface TagCount { tag: string; count: number }
export interface Note { title: string; body: string; existingTags: string[]; description?: string }
export type SelectionReason = 'frequent' | 'discovery' | 'all' | 'minimum';
export interface CandidateTag extends TagCount { reason: SelectionReason }
export interface CandidateInspection extends TagCount {
  status: 'included' | 'excluded' | 'already-present' | 'outside-pool';
  reason?: SelectionReason;
}
export interface CandidatePool {
  tags: CandidateTag[]; inspected: CandidateInspection[];
  total: number; excluded: number; existing: number; eligible: number; frequent: number; discovery: number;
}
export interface Judgment { tag: string; probability: number }
export type { EvaluationRequest } from './decision-protocol.ts';
export interface TagBatch { request: EvaluationRequest; tags: string[] }

export function normalizeTag(tag: string): string { return tag.trim().replace(/^#/, ''); }
export function tagKey(tag: string): string { return normalizeTag(tag).toLowerCase(); }

/** An explicit vocabulary may introduce tags, but never silently accepts malformed names. */
export function parseOnlyTags(text: string): string[] {
  const tags = new Map<string, string>();
  for (const entry of text.split(/[\n,]/)) {
    if (!entry.trim()) continue;
    const tag = normalizeTag(entry);
    if (!tag || !/^(?:[\p{L}\p{N}\p{M}_/-]|[^\u0020-\u007f\p{Z}\p{C}]|\u200d)+$/u.test(tag)
      || /^\p{N}+$/u.test(tag)) {
      throw new Error(`Invalid tag “${entry.trim()}”. Use tag names without spaces, one per line or separated by commas.`);
    }
    if (!tags.has(tagKey(tag))) tags.set(tagKey(tag), tag);
  }
  if (text.trim() && !tags.size) throw new Error('Enter at least one tag.');
  return [...tags.values()];
}

export function exclusionRules(text: string): string[] {
  return text.split(/[\n,]/).map(tagKey).filter(Boolean);
}

export function isExcluded(tag: string, rules: string[]): boolean {
  const key = tagKey(tag);
  return rules.some(rule => rule.endsWith('/*')
    ? key === rule.slice(0, -2) || key.startsWith(rule.slice(0, -1))
    : key === rule);
}

function stableHash(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function noteSeed(note: Pick<Note, 'title' | 'body' | 'description'>): string {
  return stableHash(`${note.title}\u0000${note.description ?? ''}\u0000${note.body}`).toString(36);
}

function discoverySample(items: TagCount[], count: number, seed: string): TagCount[] {
  if (!count || !items.length) return [];
  const levels: TagCount[][] = [];
  for (const item of items) {
    const current = levels.at(-1);
    if (current?.[0]?.count === item.count) current.push(item);
    else levels.push([item]);
  }
  const bandCount = Math.min(3, levels.length);
  const bands = Array.from({ length: bandCount }, (_, band) => levels
    .slice(Math.floor(levels.length * band / bandCount), Math.floor(levels.length * (band + 1) / bandCount))
    .flat()
    .map(item => ({ item, order: stableHash(`${seed}\u0000${item.tag}`) }))
    .sort((a, b) => a.order - b.order || a.item.tag.localeCompare(b.item.tag))
    .map(({ item }) => item));
  const selected: TagCount[] = [];
  for (let index = 0; selected.length < count; index++) {
    let added = false;
    for (const band of bands) {
      const item = band[index];
      if (item && selected.length < count) { selected.push(item); added = true; }
    }
    if (!added) break;
  }
  return selected;
}

export function selectCandidates(inventory: TagCount[], existingTags: string[], config: Config,
  seed = ''): CandidatePool {
  const merged = new Map<string, TagCount>();
  for (const item of inventory) {
    const tag = normalizeTag(item.tag);
    if (!tag || !Number.isFinite(item.count) || item.count < 0) continue;
    const key = tagKey(tag);
    const previous = merged.get(key);
    if (previous) previous.count += item.count;
    else merged.set(key, { tag, count: item.count });
  }
  const explicit = config.poolMode === 'specific' ? parseOnlyTags(config.onlyTags) : [];
  if (config.poolMode === 'specific') {
    const counts = new Map(merged);
    merged.clear();
    for (const tag of explicit) merged.set(tagKey(tag), { tag, count: counts.get(tagKey(tag))?.count ?? 0 });
  }
  const rules = config.poolMode === 'specific' ? [] : exclusionRules(config.excludedTags);
  const existing = new Set(existingTags.map(tagKey));
  let excludedCount = 0;
  let existingCount = 0;
  const ranked = [...merged.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  const eligible = ranked.filter(item => {
    if (isExcluded(item.tag, rules)) { excludedCount++; return false; }
    if (existing.has(tagKey(item.tag))) { existingCount++; return false; }
    return true;
  });
  const automaticCount = Math.min(eligible.length, Math.max(250, Math.ceil(eligible.length * 0.2)));
  let selected: CandidateTag[];
  let frequent = 0;
  let discovery = 0;
  if (config.poolMode === 'specific' || config.poolMode === 'all') {
    selected = eligible.map(item => ({ ...item, reason: 'all' }));
  } else if (config.poolMode === 'minimum') {
    selected = eligible.filter(item => item.count >= config.minimumUses)
      .map(item => ({ ...item, reason: 'minimum' }));
  } else {
    const requested = config.poolMode === 'count' ? config.poolCount
      : config.poolMode === 'auto' ? automaticCount : Math.ceil(eligible.length * config.poolPercent / 100);
    const budget = Math.min(eligible.length, requested);
    frequent = eligible.length > budget ? Math.floor(budget * config.mostUsedPercent / 100) : budget;
    discovery = budget - frequent;
    const core = eligible.slice(0, frequent).map(item => ({ ...item, reason: 'frequent' as const }));
    const sampled = discoverySample(eligible.slice(frequent), discovery, seed)
      .map(item => ({ ...item, reason: 'discovery' as const }));
    selected = [...core, ...sampled];
  }
  const selectedByKey = new Map(selected.map(item => [tagKey(item.tag), item.reason]));
  const inspected: CandidateInspection[] = ranked.map(item => {
    const key = tagKey(item.tag);
    const reason = selectedByKey.get(key);
    if (isExcluded(item.tag, rules)) return { ...item, status: 'excluded' };
    if (existing.has(key)) return { ...item, status: 'already-present' };
    return reason ? { ...item, status: 'included', reason } : { ...item, status: 'outside-pool' };
  });
  return {
    tags: selected, inspected, total: merged.size, excluded: excludedCount,
    existing: existingCount, eligible: eligible.length, frequent, discovery,
  };
}

export function parseDefinitions(text: string): Map<string, string> {
  const definitions = new Map<string, string>();
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const separator = line.indexOf('=');
    if (separator < 1 || !line.slice(separator + 1).trim()) {
      throw new Error('Write each tag definition as tag = meaning, one per line.');
    }
    definitions.set(tagKey(line.slice(0, separator)), line.slice(separator + 1).trim());
  }
  return definitions;
}

function noteWordCount(note: Pick<Note, 'body' | 'description'>): number {
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
  let count = 0;
  for (const text of [note.description ?? '', note.body]) {
    for (const segment of segmenter.segment(text)) if (segment.isWordLike) count++;
  }
  return count;
}

/** Paths that add tags without review skip short notes, whose suggestions would rest mostly on the title. */
export function thinNoteMessage(note: Pick<Note, 'body' | 'description'>,
  config: Pick<Config, 'skipShortNotes' | 'minNoteWords'>, reviewAction: string): string | undefined {
  const minimum = config.minNoteWords;
  return config.skipShortNotes && noteWordCount(note) < minimum
    ? `Fewer than ${minimum} words, too few to add tags without review. ${reviewAction}`
    : undefined;
}

export function sampleBody(body: string, maxChars: number): { text: string; truncated: boolean } {
  if (body.length <= maxChars) return { text: body, truncated: false };
  // Preserve evidence from the beginning, middle, and end instead of just the opening.
  const marker = '\n[… omitted …]\n';
  const available = Math.max(0, maxChars - 2 * marker.length);
  const section = Math.floor(available / 3);
  const middle = Math.floor((body.length - section) / 2);
  return { text: body.slice(0, section) + marker + body.slice(middle, middle + section)
    + marker + body.slice(-(available - 2 * section)), truncated: true };
}

export const STATE_BYTE_LIMIT = 28000;
export const QUESTION_BYTE_LIMIT = 30000;
const REQUEST_BYTE_LIMIT = 55000;

export function buildBatches(note: Note, pool: CandidatePool, config: Config): {
  batches: TagBatch[]; truncated: boolean; sentChars: number;
} {
  const { model, protocol } = resolveProvider(config);
  const error = modelIdError(config.provider, model);
  if (error) throw new Error(error);
  const definitions = parseDefinitions(config.definitions);
  const sampled = sampleBody(note.body, config.maxBodyChars);
  const state = {
    note: { title: note.title, description: note.description ?? '', body: sampled.text,
      existing_tags: note.existingTags },
    tagging_guidance: config.guidance,
  };
  // UTF-8 byte bounds are deliberately conservative, not a tokenizer or a cost estimate.
  const encoder = new TextEncoder();
  const jsonBytes = (value: unknown) => encoder.encode(JSON.stringify(value)).length;
  const stateBytes = jsonBytes(state);
  if (stateBytes > STATE_BYTE_LIMIT) throw new Error('Note context is too large. Reduce note characters or tagging guidance.');
  const batches: TagBatch[] = [];
  // Clef's serving schema caps questions at 64 (https://developers.cloudflare.com/ai/models/@cf/cloudflare/clef-flash/).
  // This also applies to the PrimeIntellect Clef route; OpenRouter itself has no universal 64-question cap.
  const maxQuestions = config.provider === 'openrouter'
    && ['cloudflare/clef', 'cloudflare/clef-flash'].includes(model) ? 64 : Infinity;
  const requestBytes = (batchState: unknown, batchQuestions: TagQuestion[]) =>
    jsonBytes(decisionRequest(protocol, model, batchState, batchQuestions));
  const emptyBytes = requestBytes(state, []);
  const wrapperBytes = requestBytes(null, []);
  // Measure each question once instead of reserializing the growing request. Later questions add a comma and a longer index.
  const addedBytes = (questionBytes: number, index: number) =>
    questionBytes + (index ? 1 : 0) + String(index).length - 1;
  let questions: TagQuestion[] = [];
  let tags: string[] = [];
  let bytes = emptyBytes;
  const finishBatch = () => {
    batches.push({ request: decisionRequest(protocol, model, state, questions), tags });
    questions = [];
    tags = [];
    bytes = emptyBytes;
  };
  for (const candidate of pool.tags) {
    const question = {
      instructions: {
        question: 'Should this tag be added to `note`, following `tagging_guidance`? Evaluate this tag independently; several tags may apply.',
        tag: candidate.tag,
        definition: definitions.get(tagKey(candidate.tag)) ?? (config.guidance.trim()
          ? 'Use the meaning in the tagging guidance if given. Otherwise use the ordinary meaning of the tag.'
          : 'Use the ordinary meaning of the tag.'),
      },
      criteria: {
        true: 'The tag describes a meaningful topic or function of the note and would help retrieve it, under the supplied tagging guidance.',
        false: 'The connection is incidental, unsupported, or ruled out by the tagging guidance or tag definition.',
      },
    };
    const questionBytes = jsonBytes(question);
    if (stateBytes + questionBytes > QUESTION_BYTE_LIMIT) {
      throw new Error(`Context for #${candidate.tag} is too large. Shorten its definition or the note context.`);
    }
    const encodedBytes = requestBytes(null, [question]) - wrapperBytes;
    if (tags.length && (tags.length >= maxQuestions
      || bytes + addedBytes(encodedBytes, tags.length) > REQUEST_BYTE_LIMIT)) finishBatch();
    bytes += addedBytes(encodedBytes, tags.length);
    if (bytes > REQUEST_BYTE_LIMIT) {
      throw new Error(`Context for #${candidate.tag} is too large. Shorten its definition or the note context.`);
    }
    questions.push(question);
    tags.push(candidate.tag);
  }
  if (tags.length) finishBatch();
  return { batches, truncated: sampled.truncated, sentChars: sampled.text.length };
}

export function parseJudgments(response: unknown, tags: string[], label = 'Jev'): Judgment[] {
  if (!record(response) || !record(response.answers)) throw new Error(`${label} returned no answers. Try analyzing this note again.`);
  const answers = response.answers;
  if (Object.keys(answers).length !== tags.length) throw new Error(`${label} returned an unexpected number of answers. Try analyzing this note again.`);
  return tags.map((tag, index) => {
    const answer = answers[`tag_${index}`];
    if (!record(answer) || answer.type !== 'noul' || typeof answer.noul !== 'number'
      || !Number.isFinite(answer.noul) || answer.noul < 0 || answer.noul > 1) {
      throw new Error(`${label} returned an invalid probability for #${tag}. Try analyzing this note again.`);
    }
    return { tag, probability: answer.noul };
  });
}

export function rankJudgments(judgments: Judgment[]): Judgment[] {
  return [...judgments].sort((a, b) => b.probability - a.probability || a.tag.localeCompare(b.tag));
}

export function recommendations(judgments: Judgment[], config: Config): Judgment[] {
  return rankJudgments(judgments).filter(item => item.probability >= config.minProbability).slice(0, config.maxTagsToAdd);
}
