// Defines the shared settings used by Obsidian and the CLI, including validation.
import { PROVIDERS, type ModelField, type SecretField } from './provider.ts';

export const PROVIDER_NAMES = ['typesafe', 'openrouter', 'openai', 'gemini'] as const;

export interface Config {
  provider: typeof PROVIDER_NAMES[number];
  typeSafeSecretId: string;
  apiKey: string;
  model: string;
  openRouterApiKey: string;
  openRouterSecretId: string;
  openRouterModel: string;
  openAiApiKey: string;
  openAiSecretId: string;
  openAiModel: string;
  geminiApiKey: string;
  geminiSecretId: string;
  geminiModel: string;
  poolMode: 'auto' | 'percent' | 'count' | 'minimum' | 'all' | 'specific';
  poolPercent: number;
  poolCount: number;
  minimumUses: number;
  mostUsedPercent: number;
  maxTagsToAdd: number;
  minProbability: number;
  maxBodyChars: number;
  skipShortNotes: boolean;
  minNoteWords: number;
  onlyTags: string;
  excludedTags: string;
  guidance: string;
  definitions: string;
}

export const DEFAULTS: Config = {
  provider: 'typesafe', typeSafeSecretId: '', apiKey: '', model: 'jev-latest', openRouterApiKey: '',
  openRouterSecretId: '', openRouterModel: '~typesafe/jev-latest',
  openAiApiKey: '', openAiSecretId: '', openAiModel: 'gpt-6-luna',
  geminiApiKey: '', geminiSecretId: '', geminiModel: 'gemini-decision-2',
  poolMode: 'auto', poolPercent: 20,
  poolCount: 100, minimumUses: 2, mostUsedPercent: 70,
  maxTagsToAdd: 5, minProbability: 0.75, maxBodyChars: 16000, skipShortNotes: true, minNoteWords: 20,
  onlyTags: '', excludedTags: '', guidance: '', definitions: '',
};

// Check the ID format locally. The provider determines model availability and access.
export function modelIdError(provider: Config['provider'], value: string): string | undefined {
  const spec = PROVIDERS[provider];
  const id = value.trim();
  const example = DEFAULTS[spec.modelField];
  if (provider === 'gemini') {
    if (/^gemini-decision-\d+(?:[.-][a-z0-9]+)*$/.test(id)) return;
  } else if (provider === 'openrouter') {
    if (/^~?[\w-]+\/[a-z0-9]+(?:[._:-][a-z0-9]+)*$/i.test(id)) return;
  } else if (/^[a-z0-9]+(?:[._:-][a-z0-9]+)*$/i.test(id)) return;
  return `Enter a complete ${spec.label} model ID, such as ${example}.`;
}

export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function normalizeConfig(value: unknown): Config {
  const raw = record(value) ? value : {};
  const result = { ...DEFAULTS };
  for (const key of ['onlyTags', 'excludedTags', 'guidance', 'definitions'] as const) {
    if (typeof raw[key] === 'string') result[key] = raw[key];
  }
  for (const spec of Object.values(PROVIDERS)) {
    for (const key of [spec.keyField, spec.secretField, spec.modelField]) {
      if (typeof raw[key] === 'string') result[key] = raw[key].trim();
    }
    result[spec.modelField] ||= DEFAULTS[spec.modelField];
  }
  if (PROVIDER_NAMES.includes(raw.provider as Config['provider'])) result.provider = raw.provider as Config['provider'];
  if (typeof raw.skipShortNotes === 'boolean') result.skipShortNotes = raw.skipShortNotes;
  if (raw.poolMode === 'auto' || raw.poolMode === 'percent' || raw.poolMode === 'count' || raw.poolMode === 'minimum' || raw.poolMode === 'all' || raw.poolMode === 'specific') {
    result.poolMode = raw.poolMode;
  }
  const limits = {
    poolPercent: [1, 100], poolCount: [1, 1000000], minimumUses: [1, 1000000], mostUsedPercent: [0, 100],
    maxTagsToAdd: [1, 1000],
    minProbability: [0, 1], maxBodyChars: [200, 24000], minNoteWords: [1, 100000],
  } as const;
  for (const key of Object.keys(limits) as (keyof typeof limits)[]) {
    const number = raw[key];
    if (typeof number !== 'number' || !Number.isFinite(number)) continue;
    const [min, max] = limits[key];
    result[key] = Math.min(max, Math.max(min, key === 'minProbability' ? number : Math.round(number)));
  }
  return result;
}

type KeyField = 'apiKey' | 'openRouterApiKey' | 'openAiApiKey' | 'geminiApiKey';
// Which Obsidian Secret holds each provider's key. Secret names differ between devices, so each device keeps its own links.
export type KeyLinks = Partial<Record<SecretField, string>>;
export type PersistedConfig = Omit<Config, KeyField | ModelField | SecretField> & Partial<Pick<Config, KeyField | ModelField | SecretField>>;

export function keyLinks(value: unknown): KeyLinks {
  const links: KeyLinks = {};
  if (!record(value)) return links;
  for (const { secretField } of Object.values(PROVIDERS)) {
    const id = value[secretField];
    if (typeof id === 'string') links[secretField] = id.trim();
  }
  return links;
}

// `synced` holds the links already in data.json. They are written back unchanged because devices without their own link still start from them.
export function persistedConfig(config: Config, synced: KeyLinks = {}): PersistedConfig {
  const normalized = normalizeConfig(config);
  const { apiKey, openRouterApiKey, openAiApiKey: _openAiApiKey, geminiApiKey: _geminiApiKey, ...saved }: PersistedConfig = normalized;
  // A model left at its default is not saved, so a later default reaches it.
  for (const { modelField } of Object.values(PROVIDERS)) {
    if (saved[modelField] === DEFAULTS[modelField]) delete saved[modelField];
  }
  for (const { secretField } of Object.values(PROVIDERS)) delete saved[secretField];
  return {
    ...saved,
    ...synced,
    ...(!normalized.typeSafeSecretId && apiKey ? { apiKey } : {}),
    ...(!normalized.openRouterSecretId && openRouterApiKey ? { openRouterApiKey } : {}),
  };
}
