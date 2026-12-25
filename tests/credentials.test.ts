// Verifies credential migration and CLI resolution at their public configuration boundaries.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import TagMatchPlugin from '../src/main.ts';
import { DEFAULTS, normalizeConfig, persistedConfig } from '../src/config.ts';
import { migrateLegacyCredentials } from '../src/secret-storage.ts';
import { resolveCliCredential } from '../scripts/cli/credentials.ts';

test('verified migration uses a distinct secret and removes only migrated raw keys', () => {
  const values = new Map([['tag-match-typesafe', 'someone-elses-key']]);
  const secrets = {
    listSecrets: () => [...values.keys()], getSecret: (id: string) => values.get(id) ?? null,
    setSecret: (id: string, value: string) => { values.set(id, value); },
  };
  const migrated = migrateLegacyCredentials({ ...DEFAULTS, apiKey: 'type-key', openRouterApiKey: 'router-key' }, secrets);
  assert.equal(migrated.config.typeSafeSecretId, 'tag-match-typesafe-2');
  assert.equal(migrated.config.openRouterSecretId, 'tag-match-openrouter');
  assert.deepEqual(values.get('tag-match-typesafe'), 'someone-elses-key');
  const saved = persistedConfig(migrated.config) as Record<string, unknown>;
  assert.equal('apiKey' in saved, false); assert.equal('openRouterApiKey' in saved, false);
});

test('failed migration preserves its source through an ordinary settings save', () => {
  const values = new Map<string, string>();
  const migrated = migrateLegacyCredentials({ ...DEFAULTS, apiKey: 'type-key', openRouterApiKey: 'router-key' }, {
    listSecrets: () => [...values.keys()], getSecret: id => values.get(id) ?? null,
    setSecret: (id, value) => { if (id.includes('openrouter')) throw new Error('write failed'); values.set(id, value); },
  });
  const saved = persistedConfig({ ...migrated.config, poolCount: 42 }) as unknown as Record<string, unknown>;
  assert.equal(saved.apiKey, undefined);
  assert.equal(saved.openRouterApiKey, 'router-key');
});

test('a model left at its default is not saved, so a changed default reaches it', () => {
  const saved = persistedConfig({ ...DEFAULTS, openAiModel: 'gpt-custom', geminiModel: 'gemini-decision-1' }) as Record<string, unknown>;
  assert.equal('model' in saved, false);
  assert.equal('openRouterModel' in saved, false);
  assert.equal(saved.openAiModel, 'gpt-custom');
  assert.equal(saved.geminiModel, 'gemini-decision-1');
  assert.equal(normalizeConfig(persistedConfig(DEFAULTS)).geminiModel, DEFAULTS.geminiModel);
});

test('CLI environment credentials remain provider-specific', async () => {
  const openRouter = await resolveCliCredential({ ...DEFAULTS, provider: 'openrouter' }, '/tmp/data.json', {
    TYPESAFE_API_KEY: 'wrong-provider', OPENROUTER_API_KEY: 'router-key',
  });
  assert.equal(openRouter.openRouterApiKey, 'router-key'); assert.equal(openRouter.apiKey, '');
  await assert.rejects(resolveCliCredential({ ...DEFAULTS, provider: 'openrouter' }, '/tmp/data.json', {
    TYPESAFE_API_KEY: 'wrong-provider',
  }), /OPENROUTER_API_KEY/);
});

// Runs the CLI's expression as Obsidian would, against one device's storage and secrets.
function obsidianEval(device: Device, vault = '/Vault') {
  const app = { ...device.app, vault: { adapter: { getBasePath: () => vault } } };
  return async (command: string, args: string[], options: { cwd: string }) => {
    assert.equal(command, 'obsidian'); assert.equal(args[0], 'eval'); assert.equal(options.cwd, '/Vault');
    const result = runInNewContext(args[1]!.replace(/^code=/, ''), { app }) as string;
    return { stdout: `Obsidian CLI\n${result}\n` };
  };
}

test('CLI uses the key selected on this device and falls back to the synced selection', async () => {
  const configPath = '/Vault/settings/plugins/tag-match/data.json';
  const synced = { ...DEFAULTS, typeSafeSecretId: 'laptop-name' };
  const mini = device({ 'mini-name': 'mini-key', 'laptop-name': 'other-key' });
  assert.equal((await resolveCliCredential(synced, configPath, {}, obsidianEval(mini))).apiKey, 'other-key');
  mini.storage.set('tag-match:key-links', { typeSafeSecretId: 'mini-name' });
  assert.equal((await resolveCliCredential(synced, configPath, {}, obsidianEval(mini))).apiKey, 'mini-key');
  assert.equal((await resolveCliCredential(DEFAULTS, configPath, {}, obsidianEval(mini))).apiKey, 'mini-key');
  // The development plugin keeps its own selection.
  await assert.rejects(resolveCliCredential(DEFAULTS, '/Vault/settings/plugins/tag-match-dev/data.json', {}, obsidianEval(mini)),
    /No TypeSafe key is selected on this device.*TYPESAFE_API_KEY/);
  mini.storage.set('tag-match:key-links', { typeSafeSecretId: '' });
  await assert.rejects(resolveCliCredential(synced, configPath, {}, obsidianEval(mini)), /No TypeSafe key is selected on this device/);
});

test('CLI rejects a secret returned by a different vault', async () => {
  await assert.rejects(resolveCliCredential({ ...DEFAULTS, typeSafeSecretId: 'tag-match-typesafe' },
    '/Vault/settings/plugins/tag-match/data.json', {}, async () => ({
      stdout: '{"tagMatchVault":"/Other","tagMatchSecret":"wrong-vault-secret"}',
    })), /different vault/);
});

type Device = ReturnType<typeof device>;
function device(secrets: Record<string, string>) {
  const values = new Map(Object.entries(secrets));
  const storage = new Map<string, unknown>();
  return { storage, app: {
    secretStorage: { getSecret: (id: string) => values.get(id) ?? null, listSecrets: () => [...values.keys()],
      setSecret: (id: string, value: string) => { values.set(id, value); } },
    loadLocalStorage: (key: string): unknown => structuredClone(storage.get(key) ?? null),
    saveLocalStorage: (key: string, value: unknown) => { storage.set(key, structuredClone(value)); },
    workspace: { on: () => ({}), getActiveFile: () => null },
    vault: { configDir: 'settings', adapter: { exists: async () => false } },
  } };
}

// Two devices share data.json through `synced`, as a synced vault does.
async function load(on: Device, synced: { data: Record<string, unknown> | null }) {
  const plugin = new TagMatchPlugin(on.app as never, { id: 'tag-match', version: '0.7.0' } as never);
  plugin.loadData = async () => structuredClone(synced.data);
  plugin.saveData = async (data: Record<string, unknown>) => { synced.data = structuredClone(data); };
  await plugin.onload();
  return plugin;
}

test('selecting a key on one device leaves the selection on another device alone', async () => {
  const synced = { data: null };
  const mini = device({ 'mini-name': 'mini-key' }); const laptop = device({ 'laptop-name': 'laptop-key' });
  await (await load(mini, synced)).linkKey('typesafe', 'mini-name');
  await (await load(laptop, synced)).linkKey('typesafe', 'laptop-name');
  assert.equal((await load(mini, synced)).credentialSnapshot().apiKey, 'mini-key');
  assert.equal((await load(laptop, synced)).credentialSnapshot().apiKey, 'laptop-key');
  assert.doesNotMatch(JSON.stringify(synced.data), /(mini|laptop)-(name|key)/);
});

test('a selection made before the update keeps working and no longer follows synced changes', async () => {
  const synced: { data: Record<string, unknown> } = { data: { typeSafeSecretId: 'shared-name' } };
  const mini = device({ 'shared-name': 'mini-key' });
  const plugin = await load(mini, synced);
  assert.equal(plugin.credentialSnapshot().apiKey, 'mini-key');
  await plugin.saveSettings();
  // Devices still on the old version keep reading the name from data.json.
  assert.equal(synced.data.typeSafeSecretId, 'shared-name');
  synced.data = { ...synced.data, typeSafeSecretId: 'laptop-name' };
  assert.equal((await load(mini, synced)).credentialSnapshot().apiKey, 'mini-key');
});

test('a synced selection that is missing here is not adopted, and works once its secret exists', async () => {
  const synced = { data: { typeSafeSecretId: 'laptop-name' } };
  const mini = device({});
  const plugin = await load(mini, synced);
  assert.equal(plugin.settings.typeSafeSecretId, 'laptop-name');
  assert.equal(plugin.credentialSnapshot().apiKey, '');
  assert.equal(mini.storage.size, 0);
  mini.app.secretStorage.setSecret('laptop-name', 'new-key');
  assert.equal(plugin.credentialSnapshot().apiKey, 'new-key');
});

test('clearing a selection never writes the key to data.json and stays cleared', async () => {
  const synced = { data: { typeSafeSecretId: 'shared-name', openRouterSecretId: 'router-name' } };
  const mini = device({ 'shared-name': 'private-key', 'router-name': 'private-router-key' });
  const plugin = await load(mini, synced);
  // Obsidian's picker passes null when a selection is cleared, although its types say string.
  await plugin.linkKey('typesafe', null); await plugin.linkKey('openrouter', '');
  assert.doesNotMatch(JSON.stringify(synced.data), /private/);
  const reopened = (await load(mini, synced)).credentialSnapshot();
  assert.equal(reopened.apiKey, ''); assert.equal(reopened.openRouterApiKey, '');
});

test('a key still in data.json moves to a secret selected on this device', async () => {
  const synced: { data: Record<string, unknown> } = { data: { apiKey: 'raw-key' } };
  const mini = device({});
  assert.equal((await load(mini, synced)).credentialSnapshot().apiKey, 'raw-key');
  assert.doesNotMatch(JSON.stringify(synced.data), /raw-key/);
  assert.equal((await load(mini, synced)).credentialSnapshot().apiKey, 'raw-key');
});

test('unavailable device storage still allows the synced selection', async () => {
  const mini = device({ 'shared-name': 'mini-key' });
  const broken = () => { throw new Error('Storage unavailable'); };
  Object.assign(mini.app, { loadLocalStorage: broken, saveLocalStorage: broken });
  const plugin = await load(mini, { data: { typeSafeSecretId: 'shared-name' } });
  assert.equal(plugin.credentialSnapshot().apiKey, 'mini-key');
});

test('settings changed on disk while Obsidian is open survive the next save and refresh the settings tab', async () => {
  const synced: { data: Record<string, unknown> } = { data: { typeSafeSecretId: 'mini-name', maxTagsToAdd: 5 } };
  const plugin = await load(device({ 'mini-name': 'mini-key' }), synced);
  const refreshed: unknown[] = [];
  Object.assign((plugin as unknown as { settingsTab: object }).settingsTab, { showReloadedSettings: () => { refreshed.push(plugin.settings.maxTagsToAdd); } });
  synced.data = { typeSafeSecretId: 'laptop-name', maxTagsToAdd: 9, guidance: 'From the laptop' };
  await plugin.onExternalSettingsChange();
  assert.deepEqual(refreshed, [9]);
  plugin.settings.minProbability = 0.5;
  await plugin.saveSettings();
  assert.equal(synced.data.maxTagsToAdd, 9);
  assert.equal(synced.data.guidance, 'From the laptop');
  assert.equal(synced.data.minProbability, 0.5);
  assert.equal(synced.data.typeSafeSecretId, 'laptop-name');
  assert.equal(plugin.credentialSnapshot().apiKey, 'mini-key');
});
