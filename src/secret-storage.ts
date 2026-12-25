// Links providers to Obsidian Secrets on this device, migrates legacy keys, and hydrates runtime-only credential values.
import { keyLinks, PROVIDER_NAMES, type Config, type KeyLinks } from './config.ts';
import { PROVIDERS } from './provider.ts';

export interface SecretStore { getSecret(id: string): string | null; listSecrets(): string[]; setSecret(id: string, value: string): void }
export interface DeviceStore { loadLocalStorage(key: string): unknown; saveLocalStorage(key: string, value: unknown): void }
// The CLI reads this entry too, so both must build the same key.
export const keyLinksStorageKey = (pluginId: string) => `${pluginId}:key-links`;
const details = (provider: Config['provider']) => {
  const spec = PROVIDERS[provider];
  return { key: spec.keyField, reference: spec.secretField, id: spec.secretId };
};

export function hydrateCredentials(config: Config, secrets: Pick<SecretStore, 'getSecret'>): Config {
  const next = { ...config };
  for (const provider of PROVIDER_NAMES) {
    const item = details(provider); const id = next[item.reference];
    next[item.key] = id ? secrets.getSecret(id)?.trim() ?? '' : next[item.key];
  }
  return next;
}

export function loadDeviceKeyLinks(store: DeviceStore, pluginId: string): KeyLinks {
  try { return keyLinks(store.loadLocalStorage(keyLinksStorageKey(pluginId))); }
  catch { return {}; }
}

// Saves links that work on this device but are not stored here yet, so a synced change cannot replace them.
export function adoptKeyLinks(config: Config, device: KeyLinks, store: DeviceStore, pluginId: string): void {
  const next = { ...device };
  for (const provider of PROVIDER_NAMES) {
    const { key, reference } = details(provider);
    if (next[reference] === undefined && config[reference] && config[key]) next[reference] = config[reference];
  }
  if (Object.keys(next).length === Object.keys(device).length) return;
  try { store.saveLocalStorage(keyLinksStorageKey(pluginId), next); }
  catch { /* The synced link still works. The next load tries again. */ }
}

export function migrateLegacyCredentials(config: Config, secrets: SecretStore): { config: Config; changed: boolean } {
  const next = { ...config }; let changed = false;
  for (const provider of PROVIDER_NAMES) {
    const item = details(provider); const source = next[item.key].trim();
    if (!source || next[item.reference]) continue;
    try {
      let id = item.id; let suffix = 2;
      while (secrets.listSecrets().includes(id) && secrets.getSecret(id) !== source) id = `${item.id}-${suffix++}`;
      secrets.setSecret(id, source);
      if (secrets.getSecret(id) !== source) continue;
      next[item.reference] = id; next[item.key] = source; changed = true;
    } catch { /* Keep the legacy value in data.json when migration cannot be verified. */ }
  }
  return { config: next, changed };
}
