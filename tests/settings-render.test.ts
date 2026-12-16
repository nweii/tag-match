// Exercises observable settings controls through a lightweight Obsidian runtime boundary.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FileSystemAdapter, Notice, Platform, Setting } from 'obsidian';
import { DEFAULTS, type Config } from '../src/config.ts';
import { notifyCliUpdate, TagMatchSettingsTab } from '../src/settings.ts';

interface Definition { name?: string; desc?: unknown; items?: Definition[]; render?: (setting: Setting) => void; control?: { options?: Record<string, string>; validate?: (value: string) => string | undefined }; visible?: () => boolean }
interface RenderElement { textContent: string; open: boolean; value?: unknown; all(tag: string): RenderElement[]; click?(): Promise<void>; change?(value: unknown): Promise<void> }

class Fragment {
  children: Fragment[] = [];
  text = '';
  constructor(text = '') { this.text = text; }
  appendText(text: string) { this.children.push(new Fragment(text)); }
  createEl(_tag: string, options: { text?: string } = {}) { const child = new Fragment(options.text ?? ''); this.children.push(child); return child; }
  createSpan(options: { text?: string; cls?: string } = {}) { const child = new Fragment(options.text ?? ''); this.children.push(child); return child; }
  empty() { this.text = ''; this.children = []; }
  setText(text: string) { this.text = text; this.children = []; }
  get textContent(): string { return this.text + this.children.map(child => child.textContent).join(''); }
}

function renderElement(setting: Setting): RenderElement {
  return setting.settingEl as unknown as RenderElement;
}

function setup(desktop: boolean, eligible = 3,
  poolMode: Config['poolMode'] = 'auto', installed = desktop,
  settings: Partial<Config> = {}, cliKind: 'current' | 'different' | 'newer' | 'unknown' | 'missing' = installed ? 'current' : 'missing',
  secrets: Record<string, string> = {}) {
  (Platform as { isDesktop: boolean }).isDesktop = desktop;
  const copied: string[] = [];
  Object.assign(globalThis, {
    createFragment: () => new Fragment(),
    activeWindow: { navigator: { clipboard: { writeText: async (value: string) => { copied.push(value); } } } },
  });
  const Adapter = FileSystemAdapter as unknown as new(path: string) => FileSystemAdapter;
  const app = { vault: { configDir: 'settings', adapter: new Adapter('/Vault') },
    secretStorage: { getSecret: (id: string) => secrets[id] ?? null },
    metadataCache: { getTags: () => Object.fromEntries(Array.from({ length: eligible }, (_, index) => [`#tag-${index}`, eligible - index])) } };
  const agentCliStatus = cliKind === 'missing' ? { kind: cliKind }
    : { kind: cliKind, version: cliKind === 'different' ? '0.0.9' : cliKind === 'newer' ? '0.2.0' : '0.1.2' };
  const plugin = { manifest: { id: 'tag-match', version: '0.1.2' }, agentCliStatus,
    settings: { ...DEFAULTS, poolMode, ...settings }, saveSettings: async () => {},
    refreshAgentCliStatus: async () => { plugin.agentCliStatus = { kind: 'current', version: '0.1.2' }; } };
  const tab = new TagMatchSettingsTab(app as never, plugin as never);
  const definitions = tab.getSettingDefinitions() as Definition[];
  const items = definitions.flatMap(item => item.items ?? []);
  return { items, copied, tab, plugin };
}

test('global tag constraints persist and hide irrelevant selection controls until cleared', async () => {
  const { tab, plugin, items } = setup(true, 3, 'specific', true, { onlyTags: 'new/topic, tag-0', excludedTags: 'tag-0' });
  assert.ok(items.some(item => item.name === 'Tags'));
  assert.ok(items.some(item => item.name === 'Excluded tags'));
  assert.equal(items.find(item => item.name === 'Selection method')!.visible?.(), undefined);
  assert.equal(items.find(item => item.name === 'Tags')!.visible?.(), true);
  assert.equal(items.find(item => item.name === 'Excluded tags')!.visible?.(), false);
  assert.equal(items.find(item => item.name === 'Selection mix')!.visible?.(), false);
  assert.equal(items.find(item => item.name === 'Selection summary')!.visible?.(), true);
  const summary = rendered(tab, items.find(item => item.name === 'Selection summary')!);
  assert.match(renderElement(summary).textContent, /2 specified tags to consider/);
  await tab.setControlValue('poolMode', 'count');
  assert.equal(plugin.settings.onlyTags, 'new/topic, tag-0');
  assert.equal(plugin.settings.excludedTags, 'tag-0');
  assert.equal(items.find(item => item.name === 'Tags')!.visible?.(), false);
  assert.equal(items.find(item => item.name === 'Excluded tags')!.visible?.(), true);
});

test('invalid saved explicit tags remain editable without selecting vault tags', async () => {
  const { tab, plugin, items } = setup(true, 3, 'specific', true, { onlyTags: 'two words' });
  const tags = items.find(item => item.name === 'Tags')!;
  assert.ok(tags.control?.validate?.('two words'));
  assert.equal(tags.control?.validate?.('new/topic'), undefined);
  const summary = rendered(tab, items.find(item => item.name === 'Selection summary')!);
  assert.match(renderElement(summary).textContent, /0 specified tags to consider/);
  await tab.setControlValue('onlyTags', 'new/topic');
  assert.equal(plugin.settings.onlyTags, 'new/topic');
  assert.match(renderElement(summary).textContent, /1 specified tag to consider/);
});

test('a synced secret reference without a local key prompts for this device', () => {
  for (const [provider, reference, name] of [
    ['typesafe', 'typeSafeSecretId', 'TypeSafe API key'],
    ['openrouter', 'openRouterSecretId', 'OpenRouter API key'],
    ['openai', 'openAiSecretId', 'OpenAI API key'],
    ['gemini', 'geminiSecretId', 'Gemini API key'],
  ] as const) {
    const id = `tag-match-${provider}`;
    const unselected = setup(true, 3, 'auto', true, { provider });
    const unselectedDefinition = unselected.items.find(item => item.name === name);
    assert.ok(unselectedDefinition);
    assert.match(renderElement(rendered(unselected.tab, unselectedDefinition)).textContent, /API keys do not sync between devices\./);

    const missing = setup(true, 3, 'auto', true, { provider, [reference]: id });
    const definition = missing.items.find(item => item.name === name);
    assert.ok(definition);
    const setting = rendered(missing.tab, definition);
    assert.match(renderElement(setting).textContent, /Key missing on this device\. Re-enter the API key in Obsidian Secrets, then select it here\./);
    assert.equal(renderElement(setting).all('select')[0]?.value, id);

    const loaded = setup(true, 3, 'auto', true, { provider, [reference]: id }, 'current', { [id]: 'private-key-value' });
    const loadedDefinition = loaded.items.find(item => item.name === name);
    assert.ok(loadedDefinition);
    const loadedSetting = rendered(loaded.tab, loadedDefinition);
    assert.doesNotMatch(renderElement(loadedSetting).textContent, /Key missing/);
    assert.match(renderElement(loadedSetting).textContent, /API keys do not sync between devices\./);
    assert.doesNotMatch(renderElement(loadedSetting).textContent, /private-key-value/);
  }
});

function rendered(tab: TagMatchSettingsTab, definition: Definition): Setting {
  return (tab as unknown as { renderSettingDefinition(value: Definition): Setting }).renderSettingDefinition(definition);
}

test('current desktop CLI shows its installed version without an update command', async () => {
  const { items, copied, tab } = setup(true);
  const definition = items.find(item => item.name === 'Use Tag Match with agents');
  assert.ok(definition);
  const setting = rendered(tab, definition);
  assert.match((definition.desc as Fragment).textContent, /CLI 0\.1\.2 installed\. Up to date for this plugin/);
  assert.match((definition.desc as Fragment).textContent, /\/Vault\/settings\/plugins\/tag-match\/tag-match\.mjs/);
  assert.equal(renderElement(setting).all('details').length, 0);
  const button = renderElement(setting).all('button')[1];
  await button?.click?.();
  assert.equal(copied.length, 1);
  assert.match(copied[0]!, /\/Vault\/settings\/plugins\/tag-match\/AGENT-CLI\.md/);
  assert.equal(renderElement(setting).all('button').length, 2);
});

test('different and unknown CLI builds offer an update command', () => {
  for (const kind of ['different', 'unknown'] as const) {
    const state = setup(true, 3, 'auto', true, {}, kind);
    const definition = state.items.find(item => item.name === 'Use Tag Match with agents');
    assert.ok(definition);
    const setting = renderElement(rendered(state.tab, definition));
    if (kind === 'different') assert.match((definition.desc as Fragment).textContent,
      /CLI update available for Tag Match 0\.1\.2.*CLI 0\.0\.9 installed.*in sync.*Paste the command into a terminal.*Check CLI status/);
    else assert.match((definition.desc as Fragment).textContent, /can’t tell whether it matches this plugin/);
    assert.equal(setting.all('button')[2]?.textContent, 'Copy CLI update command');
    assert.equal(setting.all('details')[0]?.all('summary')[0]?.textContent, 'Preview CLI update command');
  }
});

test('a newer CLI does not offer a command that would downgrade it', () => {
  const state = setup(true, 3, 'auto', true, {}, 'newer');
  const definition = state.items.find(item => item.name === 'Use Tag Match with agents');
  assert.ok(definition);
  assert.match((definition.desc as Fragment).textContent, /CLI 0\.2\.0 installed\. It is newer than this plugin \(0\.1\.2\)/);
  const setting = renderElement(rendered(state.tab, definition));
  assert.equal(setting.all('button').length, 2);
  assert.equal(setting.all('details').length, 0);
});

test('Check CLI status refreshes the displayed status without reloading Obsidian', async () => {
  const state = setup(true, 3, 'auto', true, {}, 'different');
  const definition = state.items.find(item => item.name === 'Use Tag Match with agents');
  assert.ok(definition);
  let updates = 0;
  state.tab.update = () => { updates++; };
  await renderElement(rendered(state.tab, definition)).all('button')[0]?.click?.();
  assert.equal(updates, 1);
  assert.deepEqual(state.plugin.agentCliStatus, { kind: 'current', version: '0.1.2' });
  const refreshed = (state.tab.getSettingDefinitions() as Definition[]).flatMap(item => item.items ?? [])
    .find(item => item.name === 'Use Tag Match with agents');
  assert.ok(refreshed);
  assert.match((refreshed.desc as Fragment).textContent, /Up to date for this plugin/);
});

test('tag selection controls follow the selected range and preserve the legacy minimum option', () => {
  const definitions = (mode: 'auto' | 'percent' | 'count' | 'minimum' | 'all') => setup(true, 101, mode).items;
  const visible = (items: Definition[], name: string) => items.find(item => item.name === name)?.visible?.() ?? true;
  assert.equal(visible(definitions('auto'), 'Share from most-used tags'), true);
  assert.equal(visible(definitions('percent'), 'Selection size'), true);
  assert.equal(visible(definitions('all'), 'Selection mix'), false);
  const minimum = definitions('minimum').find(item => item.name === 'Selection method');
  assert.equal(minimum?.control?.options?.minimum, 'Tags used at least X times');
  const automatic = definitions('auto').find(item => item.name === 'Selection method');
  assert.equal(automatic?.control?.options?.minimum, undefined);
});

test('percentage size and selection mix show their live counts and balance', async () => {
  const state = setup(true, 2452, 'percent', true, { poolPercent: 20, mostUsedPercent: 70 });
  const size = state.items.find(item => item.name === 'Selection size' && item.visible?.());
  const mix = state.items.find(item => item.name === 'Selection mix');
  assert.ok(size); assert.ok(mix);
  assert.equal((size.desc as Fragment).textContent, '20% of all tags. Current selection: 491 tags');
  assert.equal((mix.desc as Fragment).textContent, '491 tags = 343 most-used + 148 sampled');
  const sizeSetting = rendered(state.tab, size);
  const renderedMix = renderElement(rendered(state.tab, mix));
  // Live refreshes find displays by class across the whole tab, so the mix row must be inside it.
  (state.tab.containerEl as unknown as { children: unknown[] }).children.push(renderedMix);
  assert.match(renderedMix.textContent, /Most-used 70%30% Other tags/);
  const slider = renderedMix.all('input')[0];
  await slider?.change?.(60);
  assert.equal(state.tab.getControlValue('mostUsedPercent'), 60);
  const sizeSlider = renderElement(sizeSetting).all('input')[0];
  await sizeSlider?.change?.(30);
  assert.match(renderElement(sizeSetting).textContent, /30% of all tags\. Current selection: 736 tags/);
  assert.match(renderedMix.textContent, /736 tags = 441 most-used \+ 295 sampled/);
  // The balance slider must survive a live refresh rather than being replaced by the count text.
  assert.equal(renderedMix.all('input').length, 1);
  assert.match(renderedMix.textContent, /Most-used 60%40% Other tags/);
});

test('tagging prompt copies current counts and context without credentials or local paths', async () => {
  const { items, copied, tab } = setup(true, 2, 'auto', true, {
    guidance: 'Prefer durable topics.', definitions: 'work = professional activity', excludedTags: 'private/*',
    apiKey: 'type-secret', openRouterApiKey: 'router-secret',
  });
  const definition = items.find(item => item.name === 'Draft guidance with an agent');
  assert.ok(definition);
  const setting = rendered(tab, definition);
  const details = renderElement(setting).all('details')[0];
  assert.equal(details?.open, false);
  assert.equal(details?.all('summary')[0]?.textContent, 'Preview prompt');
  await renderElement(setting).all('button')[0]?.click?.();
  const prompt = copied[0] ?? '';
  assert.match(prompt, /#tag-0\t2/);
  assert.match(prompt, /Prefer durable topics/);
  assert.match(prompt, /work = professional activity/);
  assert.match(prompt, /private\/\*/);
  assert.doesNotMatch(prompt, /type-secret|router-secret|\/Vault/);
  assert.match(prompt, /Do not edit notes, tags, or settings\.[\s\S]*```json[\s\S]*```tsv[\s\S]*#tag-0\t2[\s\S]*```$/);
});

test('desktop without the CLI offers a pinned install command', async () => {
  const { items, copied, tab } = setup(true, 3, 'auto', false);
  const definition = items.find(item => item.name === 'Use Tag Match with agents');
  assert.ok(definition);
  const setting = rendered(tab, definition);
  assert.equal(renderElement(setting).all('button')[1]?.textContent, 'Copy install command');
  assert.equal(renderElement(setting).all('details')[0]?.all('summary')[0]?.textContent, 'Preview install command');
  await renderElement(setting).all('button')[1]?.click?.();
  assert.match(copied[0]!, /curl -fsSL/);
  assert.match(copied[0]!, /releases\/download\/0\.1\.2\/install-cli\.mjs/);
  assert.match(copied[0]!, /'\/Vault\/settings\/plugins\/tag-match'/);
});

test('mobile settings expose no local path, copy action, or preview', () => {
  const { items, tab } = setup(false);
  const definition = items.find(item => item.name === 'Use Tag Match with agents');
  assert.ok(definition);
  const setting = rendered(tab, definition);
  assert.equal(renderElement(setting).all('button').length, 0);
  assert.equal(renderElement(setting).all('details').length, 0);
  assert.doesNotMatch(String(definition.desc) + renderElement(setting).textContent, /\/Vault|AGENT-CLI/);
});

test('development settings identify the build and avoid unpublished release downloads', () => {
  const { tab, plugin } = setup(true, 3, 'auto', false);
  plugin.manifest.id = 'tag-match-dev';
  Object.assign(plugin, { buildIdentifier: 'abc1234+' });
  const definitions = tab.getSettingDefinitions() as Definition[];
  const items = definitions.flatMap(item => item.items ?? []);
  const agent = rendered(tab, items.find(item => item.name === 'Use Tag Match with agents')!);
  assert.equal(renderElement(agent).all('button').length, 1);
  assert.equal(renderElement(agent).all('details').length, 0);
  assert.match(String(items.find(item => item.name === 'Use Tag Match with agents')!.desc), /development build installer/);
  const about = items.find(item => item.name === 'Created by Nathan Cheng')!;
  assert.match(renderElement(rendered(tab, about)).textContent, /Version 0\.1\.2 · Development build abc1234\+/);
});

test('selecting automatic mode considers every tag in a small vocabulary', async () => {
  const { items, tab } = setup(true, 101, 'percent');
  const mode = items.find(item => item.name === 'Selection method');
  assert.ok(mode);
  const modeSetting = rendered(tab, mode);
  const select = renderElement(modeSetting).all('select')[0];
  await select?.change?.('auto');
  assert.equal(tab.getControlValue('poolMode'), 'auto');
  const definitions = tab.getSettingDefinitions() as Definition[];
  const automatic = definitions.flatMap(item => item.items ?? [])
    .find(item => item.name === 'Default selection') as Definition;
  assert.match((automatic.desc as Fragment).textContent, /101 tags/);
});

test('the minimum word count shows only while short notes are skipped', async () => {
  const { tab, items } = setup(true, 3, 'auto', true);
  const minimum = items.find(item => item.name === 'Minimum words')!;
  assert.equal(minimum.visible?.(), true);
  await tab.setControlValue('skipShortNotes', false);
  assert.equal(minimum.visible?.(), false);
});

test('notify once per changed companion, only for an actionable stable update', () => {
  const messages = (Notice as unknown as { messages: string[] }).messages;
  const start = messages.length;
  let saved: string | undefined;
  const app = { loadLocalStorage: () => saved, saveLocalStorage: (_key: string, value: string) => { saved = value; } };
  for (const kind of ['current', 'unknown', 'missing', 'newer', 'different'] as const) {
    const { plugin } = setup(true, 3, 'auto', true, {}, kind);
    notifyCliUpdate({ ...plugin, app } as never, 'first');
    notifyCliUpdate({ ...plugin, app } as never, 'first');
    notifyCliUpdate({ ...plugin, app } as never, 'second');
    plugin.manifest.id = 'tag-match-dev';
    notifyCliUpdate({ ...plugin, app } as never, 'third');
    assert.equal(messages.length - start, kind === 'different' ? 2 : 0);
  }
});

test('copying an update on Windows gives PowerShell and verification steps', async () => {
  (Platform as { isWin: boolean }).isWin = true;
  try {
    const state = setup(true, 3, 'auto', true, {}, 'different');
    const definition = state.items.find(item => item.name === 'Use Tag Match with agents')!;
    await renderElement(rendered(state.tab, definition)).all('button')[2]?.click?.();
    assert.match(state.copied[0]!, /Invoke-WebRequest/);
    assert.match((Notice as unknown as { messages: string[] }).messages.at(-1)!, /Paste.*PowerShell.*Enter.*Check CLI status/);
  } finally { (Platform as { isWin: boolean }).isWin = false; }
});

test('incomplete model edits keep the last valid model in settings and the disclosure', async () => {
  const { items, plugin, tab } = setup(true, 3, 'auto', true, { provider: 'gemini' });
  const validate = items.find(item => item.name === 'Gemini model')!.control!.validate!;
  const intro = () => ((tab.getSettingDefinitions()[0] as Definition).desc as Fragment).textContent;
  let saves = 0;
  plugin.saveSettings = async () => { saves++; };
  for (const invalid of ['', 'gemini-de', 'gemini-decision-', 'gemini decision 2']) {
    assert.match(validate(invalid)!, /complete Gemini model ID.*gemini-decision-2/);
    await tab.setControlValue('geminiModel', invalid);
    assert.equal(plugin.settings.geminiModel, DEFAULTS.geminiModel);
    assert.match(intro(), /using gemini-decision-2\./);
  }
  assert.equal(saves, 0);
  assert.equal(validate(' gemini-decision-1 '), undefined);
  await tab.setControlValue('geminiModel', ' gemini-decision-1 ');
  assert.equal(saves, 1);
  assert.match(intro(), /using gemini-decision-1\./);
});

test('malformed saved models stay editable and out of the disclosure', () => {
  const { tab } = setup(true, 3, 'auto', true, { provider: 'gemini', geminiModel: 'gemini-de' });
  const intro = (tab.getSettingDefinitions()[0] as Definition).desc as Fragment;
  assert.equal(tab.getControlValue('geminiModel'), 'gemini-de');
  assert.doesNotMatch(intro.textContent, /gemini-de/);
  assert.match(intro.textContent, /Enter a valid model ID/);
});

test('provider model fields accept aliases and reject malformed IDs', () => {
  const { items } = setup(true);
  for (const [label, valid, invalid] of [
    ['OpenRouter', '~typesafe/jev-latest', 'typesafe/'],
    ['OpenRouter', 'cloudflare/clef-flash', 'https://example.com/foo'],
    ['TypeSafe', 'jev-1.13', 'jev-'],
    ['OpenAI', 'gpt-6-luna', 'gpt 6'],
  ] as const) {
    const validate = items.find(item => item.name === label + ' model')!.control!.validate!;
    assert.equal(validate(valid), undefined);
    assert.ok(validate(invalid));
  }
});

test('the author row has separate Third Wind and coffee actions', async () => {
  const { items, tab } = setup(true);
  const opened: string[] = [];
  Object.assign(activeWindow, { open: (url: string) => opened.push(url) });
  const row = rendered(tab, items.find(item => item.name === 'Created by Nathan Cheng')!);
  const buttons = renderElement(row).all('button');
  assert.deepEqual(buttons.map(button => button.textContent), ['More tools', 'Buy me a coffee']);
  for (const button of buttons) await button.click?.();
  assert.deepEqual(opened, ['https://thirdwind.fyi/', 'https://buymeacoffee.com/nthnwei']);
});
