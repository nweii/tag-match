// Exercises observable settings controls through a lightweight Obsidian runtime boundary.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FileSystemAdapter, Notice, Platform, Setting } from 'obsidian';
import { DEFAULTS, normalizeConfig, persistedConfig, type Config } from '../src/config.ts';
import { parseDefinitions } from '../src/core.ts';
import { PROVIDERS, resolveProvider } from '../src/provider.ts';
import { notifyCliUpdate } from '../src/cli-settings.ts';
import { TagMatchSettingsTab } from '../src/settings.ts';

interface Definition { heading?: string; displayValue?: string; type?: string; name?: string; desc?: unknown; items?: Definition[]; render?: (setting: Setting) => void; control?: { placeholder?: string; options?: Record<string, string>; validate?: (value: string) => string | undefined }; visible?: () => boolean }
interface RenderElement { 'aria-label'?: string; href?: string; icon?: string; textContent: string; open: boolean; value?: unknown; all(tag: string): RenderElement[]; click?(): Promise<void>; change?(value: unknown): Promise<void> }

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
    window: { setTimeout: () => 1, clearTimeout: () => {} },
    activeWindow: Object.assign(new EventTarget(), { navigator: { clipboard: { writeText: async (value: string) => { copied.push(value); } } } }),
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
  return { items, copied, tab, plugin, app };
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
    assert.match(renderElement(rendered(unselected.tab, unselectedDefinition)).textContent, /[Yy]our key and this selection stay on this device\./);

    const missing = setup(true, 3, 'auto', true, { provider, [reference]: id });
    const definition = missing.items.find(item => item.name === name);
    assert.ok(definition);
    const setting = rendered(missing.tab, definition);
    assert.match(renderElement(setting).textContent, /Key missing on this device\. Select the Obsidian Secret that holds your .+ key, or create one\./);
    assert.equal(renderElement(setting).all('select')[0]?.value, id);

    const loaded = setup(true, 3, 'auto', true, { provider, [reference]: id }, 'current', { [id]: 'private-key-value' });
    const loadedDefinition = loaded.items.find(item => item.name === name);
    assert.ok(loadedDefinition);
    const loadedSetting = rendered(loaded.tab, loadedDefinition);
    assert.doesNotMatch(renderElement(loadedSetting).textContent, /Key missing/);
    assert.match(renderElement(loadedSetting).textContent, /[Yy]our key and this selection stay on this device\./);
    assert.doesNotMatch(renderElement(loadedSetting).textContent, /private-key-value/);
  }
});

test('showing reloaded settings discards the old value in a focused field but leaves instruction editors focused', async () => {
  for (const instructions of [false, true]) {
    const { tab, plugin } = setup(true, 3, 'auto', true, { maxTagsToAdd: 40 });
    let blurred = false; let updates = 0;
    window.setTimeout = ((callback: () => void) => setTimeout(callback, 0)) as never;
    // Like Obsidian's number field, this awaits validation after losing focus, then saves what it shows.
    const focused = { closest: () => instructions ? {} : null,
      blur: () => { blurred = true; void (async () => { await Promise.resolve(); await tab.setControlValue('maxTagsToAdd', 32); })(); } };
    Object.assign(tab, { update: () => { updates++; },
      containerEl: { contains: (element: unknown) => element === focused, ownerDocument: { activeElement: focused } } });
    await tab.showReloadedSettings();
    assert.equal(plugin.settings.maxTagsToAdd, 40);
    assert.equal(blurred, !instructions);
    assert.equal(updates, 1);
    await tab.setControlValue('maxTagsToAdd', 7);
    assert.equal(plugin.settings.maxTagsToAdd, 7);
  }
});

function rendered(tab: TagMatchSettingsTab, definition: Definition): Setting {
  return (tab as unknown as { renderSettingDefinition(value: Definition): Setting }).renderSettingDefinition(definition);
}

test('Setup keeps the selected provider, its credentials and model together above command-line access', async () => {
  const { tab } = setup(true);
  for (const provider of ['typesafe', 'openrouter', 'openai', 'gemini'] as const) {
    await tab.setControlValue('provider', provider);
    const groups = (tab.getSettingDefinitions() as Definition[]).filter(item => item.type === 'group');
    assert.equal(groups[0]?.heading, 'Setup');
    assert.equal(groups[1]?.heading, 'Tags to consider');
    const rows = groups[0].items!.filter(item => item.visible?.() !== false);
    const label = PROVIDERS[provider].label;
    assert.deepEqual(rows.map(item => item.name), [
      'Tag matching provider', `${label} API key`, `${label} model`, 'Command-line access',
    ]);
    assert.equal(rows[0]?.control?.options?.[provider], label);
    assert.equal(rows[0]?.desc, 'Choose the service Tag Match uses to score tags.');
    assert.equal(rows[3]?.desc, 'Let scripts and AI agents run Tag Match with these settings.');
  }
});

function cliPage(tab: TagMatchSettingsTab) {
  const group = (tab.getSettingDefinitions() as Definition[]).find(item => item.heading === 'Setup');
  const page = group?.items?.find(item => item.name === 'Command-line access');
  assert.equal(page?.type, 'page');
  const rows = page.items!.flatMap(item => item.type === 'group' ? item.items! : [item]);
  const row = (name: string) => renderElement(rendered(tab, rows.find(item => item.name === name)!));
  return { page, rows, row };
}

const noticeMessages = () => (Notice as unknown as { messages: string[] }).messages;

test('the main entry shows the installed version and the subpage separates CLI and agent actions', async () => {
  const { tab, copied } = setup(true);
  const { page, rows, row } = cliPage(tab);
  assert.equal(page.displayValue, '0.1.2');
  assert.deepEqual(rows.map(item => item.name), ['Tag Match CLI', 'Agent instructions']);
  const cli = row('Tag Match CLI');
  assert.doesNotMatch(cli.textContent, /up to date/);
  assert.equal(cli.all('button')[0]?.['aria-label'], 'Check CLI status');
  assert.equal(cli.all('button')[0]?.icon, 'refresh-cw');
  const [setupDetails, location] = cli.all('details');
  assert.equal(setupDetails?.open, false);
  assert.match(setupDetails.textContent, /Setup requirements.*Node.js 22.*Obsidian Secrets.*vault open.*environment variable/);
  assert.equal(location?.open, false);
  assert.equal(location?.all('summary')[0]?.textContent, 'CLI location');
  assert.equal(location?.all('code')[0]?.textContent, '/Vault/settings/plugins/tag-match/tag-match.mjs');
  const prompt = row('Agent instructions').all('button')[0]!;
  assert.equal(prompt.textContent, 'Copy agent prompt');
  await prompt.click?.();
  assert.match(copied[0]!, /\/Vault\/settings\/plugins\/tag-match\/AGENT-CLI\.md/);
  assert.match(noticeMessages().at(-1)!, /Paste it into your agent’s chat/);
});

test('update is visible before opening the page and the copy action leaves the layout unchanged', async () => {
  const { tab, copied } = setup(true, 3, 'auto', true, {}, 'different');
  const { page, rows, row } = cliPage(tab);
  const update = 'Update available (0.1.2)';
  assert.equal(page.displayValue, 'Update available');
  assert.match(row('Tag Match CLI').textContent, /0\.0\.9/);
  assert.deepEqual(rows.map(item => item.name), ['Tag Match CLI', update, 'Agent instructions']);
  const panel = row(update);
  const preview = panel.all('details')[0]!;
  assert.equal(preview.all('summary')[0]?.textContent, 'Preview command');
  assert.equal(preview.open, false);
  const button = panel.all('button')[0]!;
  assert.equal(button.textContent, 'Copy update command');
  const before = panel.textContent;
  await button.click?.();
  assert.equal(copied[0], preview.all('code')[0]?.textContent);
  assert.equal(panel.textContent, before);
  assert.equal(preview.open, false);
  assert.match(noticeMessages().at(-1)!, /Update command copied.*Paste.*terminal.*Enter/);
});

test('uncertain CLI versions allow reinstall only when a downgrade can be ruled out', () => {
  const { tab, plugin } = setup(true, 3, 'auto', true, {}, 'unknown');
  const panel = cliPage(tab).row('Compatibility unknown');
  assert.equal(panel.all('button')[0]?.textContent, 'Copy reinstall command');
  plugin.agentCliStatus.version = 'unreadable';
  assert.equal(cliPage(tab).row('Compatibility unknown').all('button').length, 0);
});

test('a failed copy opens the preview without claiming success', async () => {
  const { tab } = setup(true, 3, 'auto', true, {}, 'different');
  activeWindow.navigator.clipboard.writeText = async () => { throw new Error('Clipboard unavailable'); };
  const panel = cliPage(tab).row('Update available (0.1.2)');
  await panel.all('button')[0]?.click?.();
  assert.equal(panel.all('details')[0]?.open, true);
  assert.match(noticeMessages().at(-1)!, /Could not copy/);
});

test('a newer CLI does not offer a command that would downgrade it', () => {
  const { tab } = setup(true, 3, 'auto', true, {}, 'newer');
  const { rows, page } = cliPage(tab);
  assert.equal(page.displayValue, '0.2.0');
  assert.deepEqual(rows.map(item => item.name), ['Tag Match CLI', 'Newer CLI installed', 'Agent instructions']);
  assert.match(String(rows[1]?.desc), /newer than Tag Match 0\.1\.2/);
});

test('refresh replaces the update row and confirms the new version temporarily', async () => {
  const { tab } = setup(true, 3, 'auto', true, {}, 'different');
  let updates = 0;
  tab.update = () => { updates++; };
  await cliPage(tab).row('Tag Match CLI').all('button')[0]?.click?.();
  assert.equal(updates, 1);
  const { page, row, rows } = cliPage(tab);
  assert.equal(page.displayValue, '0.1.2');
  assert.equal(rows.length, 2);
  let expire = () => {};
  Object.assign(window, { setTimeout: (fn: () => void) => { expire = fn; return 1; } });
  const cli = row('Tag Match CLI');
  assert.match(cli.textContent, /CLI up to date/);
  expire();
  assert.doesNotMatch(cli.textContent, /CLI up to date/);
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
  assert.equal((size.desc as Fragment).textContent, '20% · 491 of 2,452 eligible tags');
  assert.equal((mix.desc as Fragment).textContent, '491 tags = 343 most used + 148 sampled');
  const sizeSetting = rendered(state.tab, size);
  const renderedMix = renderElement(rendered(state.tab, mix));
  // Live refreshes find displays by class across the whole tab, so the mix row must be inside it.
  (state.tab.containerEl as unknown as { children: unknown[] }).children.push(renderedMix);
  assert.match(renderedMix.textContent, /Most used 70%30% Sampled/);
  const slider = renderedMix.all('input')[0];
  await slider?.change?.(60);
  assert.equal(state.tab.getControlValue('mostUsedPercent'), 60);
  const sizeSlider = renderElement(sizeSetting).all('input')[0];
  await sizeSlider?.change?.(30);
  assert.match(renderElement(sizeSetting).textContent, /30% · 736 of 2,452 eligible tags/);
  assert.match(renderedMix.textContent, /736 tags = 441 most used \+ 295 sampled/);
  // The balance slider must survive a live refresh rather than being replaced by the count text.
  assert.equal(renderedMix.all('input').length, 1);
  assert.match(renderedMix.textContent, /Most used 60%40% Sampled/);
});

test('the default selection shows the eligible vault size and the sampled share after exclusions', async () => {
  const state = setup(true, 2508, 'auto', true, { excludedTags: Array.from({ length: 8 }, (_, i) => 'tag-' + i).join(',') });
  const description = (name: string) => (state.items.find(item => item.name === name)!.desc as Fragment).textContent;
  assert.match(description('Default selection'), /^500 of 2,500 eligible tags/);
  assert.equal(description('Selection mix'), '500 tags = 350 most used + 150 sampled');
  await state.tab.setControlValue('excludedTags', '');
  assert.match(description('Default selection'), /^502 of 2,508 eligible tags/);
  assert.equal(description('Selection mix'), '502 tags = 351 most used + 151 sampled');
});

test('tagging prompt copies current counts and context without credentials or local paths', async () => {
  const { items, copied, tab } = setup(true, 2, 'auto', true, {
    guidance: 'Prefer durable topics.', definitions: 'work = professional activity', excludedTags: 'private/*',
    apiKey: 'type-secret', openRouterApiKey: 'router-secret',
  });
  const page = items.find(item => item.name === 'Tagging instructions');
  const definition = page?.items?.[0]?.items?.find(item => item.name === 'Draft instructions with an agent');
  assert.ok(definition);
  const setting = rendered(tab, definition);
  const details = renderElement(setting).all('details')[0];
  assert.equal(details?.open, false);
  assert.equal(details?.all('summary')[0]?.textContent, 'Preview prompt');
  await renderElement(setting).all('button')[0]?.click?.();
  const prompt = copied[0] ?? '';
  assert.match(prompt, /#tag-0\t2/);
  assert.match(prompt, /one note at a time.*title, description, existing tags, and body or excerpts/);
  assert.match(prompt, /general guidance and that tag’s definition/);
  assert.match(prompt, /what evidence in the note/);
  assert.match(prompt, /For example, `#sf = Science fiction\. Skip references to San Francisco\.`/);
  assert.match(prompt, /Prefer durable topics/);
  assert.match(prompt, /work = professional activity/);
  assert.match(prompt, /private\/\*/);
  assert.doesNotMatch(prompt, /type-secret|router-secret|\/Vault/);
  assert.match(prompt, /Do not edit notes, tags, or settings\.[\s\S]*```json[\s\S]*```tsv[\s\S]*#tag-0\t2[\s\S]*```$/);
});

test('first install explains the CLI and shows requirements before the command, then refresh reveals the agent prompt', async () => {
  const { copied, tab, plugin } = setup(true, 3, 'auto', false);
  const detectInstalled = plugin.refreshAgentCliStatus;
  plugin.refreshAgentCliStatus = async () => {};
  const { page, rows, row } = cliPage(tab);
  assert.equal(page.displayValue, 'Optional');
  assert.deepEqual(rows.map(item => item.name), ['Tag Match CLI', 'Setup requirements', 'Install Tag Match CLI']);
  const cli = row('Tag Match CLI');
  assert.match(cli.textContent, /terminal.*scripts.*agent.*approve.*provider, model/);
  const link = cli.all('a')[0]!;
  assert.equal(link.textContent, 'Learn more');
  assert.equal(link.href, 'https://github.com/nweii/tag-match/blob/main/docs/agent-cli.md');
  assert.equal(cli.all('button').length, 0);
  const requirements = row('Setup requirements');
  assert.equal(requirements.all('details').length, 0);
  assert.match(requirements.textContent, /Node.js 22.*Obsidian Secrets.*vault open.*environment variable/);
  const action = row('Install Tag Match CLI');
  assert.match(action.textContent, /Paste.*terminal.*Enter/);
  assert.deepEqual(action.all('summary').map(el => el.textContent), ['Preview command']);
  const [install] = action.all('button');
  assert.equal(install?.textContent, 'Copy install command');
  await install?.click?.();
  assert.match(noticeMessages().at(-1)!, /Install command copied.*Paste.*terminal.*Enter/);
  assert.match(copied[0]!, /curl -fsSL/);
  assert.equal(copied[0], action.all('code')[0]?.textContent);
  assert.match(copied[0]!, /releases\/download\/0\.1\.2\/install-cli\.mjs/);
  assert.match(copied[0]!, /'\/Vault\/settings\/plugins\/tag-match'/);
  await install?.click?.();
  assert.equal(cli.all('button').length, 1);
  const [refresh] = cli.all('button');
  assert.equal(refresh?.['aria-label'], 'Check CLI status');
  await refresh?.click?.();
  assert.match(cli.textContent, /CLI not found/);
  plugin.refreshAgentCliStatus = detectInstalled;
  await refresh?.click?.();
  assert.equal(cliPage(tab).rows[1]?.name, 'Agent instructions');
});

test('returning to the CLI page detects an installation even if copying failed', async () => {
  const { tab, plugin } = setup(true, 3, 'auto', false);
  const detectInstalled = plugin.refreshAgentCliStatus;
  plugin.refreshAgentCliStatus = async () => {};
  const { row } = cliPage(tab);
  const cli = row('Tag Match CLI');
  const settingsWindow = new EventTarget();
  Object.defineProperty(cli, 'win', { value: settingsWindow });
  activeWindow.navigator.clipboard.writeText = async () => { throw new Error('Clipboard unavailable'); };
  await row('Install Tag Match CLI').all('button')[0]?.click?.();
  assert.equal(cli.all('button').length, 0);
  let updates = 0;
  tab.update = () => { updates++; };
  plugin.refreshAgentCliStatus = detectInstalled;
  settingsWindow.dispatchEvent(new Event('focus'));
  await Promise.resolve();
  assert.equal(updates, 1);
  assert.equal(cliPage(tab).page.displayValue, '0.1.2');
  assert.doesNotMatch(cliPage(tab).row('Tag Match CLI').textContent, /up to date/);
});

test('mobile settings expose no local path, copy action, or preview', () => {
  const { tab } = setup(false);
  const { rows, page } = cliPage(tab);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.render, undefined);
  assert.equal(page.desc, 'Available on desktop.');
  assert.equal(page.displayValue, undefined);
  assert.doesNotMatch(JSON.stringify(page), /\/Vault|AGENT-CLI/);
});

test('development settings identify the build and avoid unpublished release downloads', () => {
  const { tab, plugin } = setup(true, 3, 'auto', false);
  plugin.manifest.id = 'tag-match-dev';
  Object.assign(plugin, { buildIdentifier: 'abc1234+' });
  const definitions = tab.getSettingDefinitions() as Definition[];
  const items = definitions.flatMap(item => item.items ?? []);
  const { row, rows } = cliPage(tab);
  const agent = row('Tag Match CLI');
  assert.equal(agent.all('button').length, 0);
  assert.doesNotMatch(agent.textContent, /install-cli|Preview command/);
  assert.match(String(rows.find(item => item.name === 'Development CLI')?.desc), /development build installer/);
  assert.ok(!rows.some(item => item.name === 'Install Tag Match CLI'));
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
  assert.match((automatic.desc as Fragment).textContent, /All 101 eligible tags/);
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
    if (kind === 'different') assert.match(messages[start]!, /Command-line access/);
  }
});

test('the copy toast names the platform terminal and the Windows command uses PowerShell', async () => {
  const platform = Platform as { isWin: boolean; isMacOS: boolean };
  try {
    for (const windows of [true, false]) {
      platform.isWin = windows;
      platform.isMacOS = !windows;
      const { tab, copied } = setup(true, 3, 'auto', true, {}, 'different');
      await cliPage(tab).row('Update available (0.1.2)').all('button')[0]?.click?.();
      assert.match(copied[0]!, windows ? /Invoke-WebRequest/ : /curl/);
      assert.match(noticeMessages().at(-1)!, windows ? /Paste.*PowerShell.*Enter/ : /Paste.*Terminal.*Enter/);
    }
  } finally { platform.isWin = false; platform.isMacOS = false; }
});

test('incomplete model edits keep the last valid model in settings and the disclosure', async () => {
  const { items, plugin, tab } = setup(true, 3, 'auto', true, { provider: 'gemini' });
  const validate = items.find(item => item.name === 'Gemini model')!.control!.validate!;
  const intro = () => ((tab.getSettingDefinitions()[0] as Definition).desc as Fragment).textContent;
  let saves = 0;
  plugin.saveSettings = async () => { saves++; };
  for (const invalid of ['gemini-de', 'gemini-decision-', 'gemini decision 2']) {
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

test('clearing a model removes its override and leaves the default as a placeholder', async () => {
  for (const [provider, custom] of [
    ['typesafe', 'jev-1.13'], ['openrouter', 'cloudflare/clef-flash'],
    ['openai', 'gpt-custom'], ['gemini', 'gemini-decision-1'],
  ] as const) {
    const { modelField, label } = PROVIDERS[provider];
    const { tab, items, plugin } = setup(true, 3, 'auto', true, { provider });
    const control = items.find(item => item.name === label + ' model')!.control!;
    assert.equal(tab.getControlValue(modelField), '');
    assert.equal(control.placeholder, DEFAULTS[modelField]);
    for (const blank of ['', '   ']) {
      await tab.setControlValue(modelField, custom);
      assert.equal(tab.getControlValue(modelField), custom);
      assert.equal(control.validate?.(blank), undefined);
      await tab.setControlValue(modelField, blank);
      assert.equal(tab.getControlValue(modelField), '');
      assert.equal(resolveProvider(plugin.settings).model, DEFAULTS[modelField]);
      const intro = (tab.getSettingDefinitions()[0] as Definition).desc as Fragment;
      assert.ok(intro.textContent.includes(`using ${DEFAULTS[modelField]}.`));
      const saved = persistedConfig(plugin.settings);
      assert.equal(Object.hasOwn(saved, modelField), false);
      assert.equal(resolveProvider(normalizeConfig(saved)).model, DEFAULTS[modelField]);
    }
  }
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

test('the instructions page keeps raw values on save, validates both fields and refreshes a local preview', async () => {
  const guidance = '  Preserve whitespace. \r\n[[Rules#Topics]]\r\n\\[[Literal]]';
  const definitions = '  work = Office projects  \r\n[[Rules#Definitions]]\r\n';
  const { app, tab, plugin, items, copied } = setup(true, 2, 'auto', true, { guidance, definitions });
  let note = '# Topics\nUse durable topics.\n# Definitions\nbook = Printed material';
  const file = { path: 'Rules.md', extension: 'md' };
  Object.assign(app.vault, {
    getMarkdownFiles: () => [file], getFileByPath: () => file, cachedRead: async () => note,
  });
  const saved: Config[] = [];
  plugin.saveSettings = async () => { saved.push(normalizeConfig(persistedConfig(plugin.settings))); };
  const page = items.find(entry => entry.name === 'Tagging instructions')!;
  assert.equal(page.type, 'page');
  assert.equal(items.some(item => item.name === 'Tag definitions'), false);
  const rows = page.items![0]!.items!;
  const render = (name: string) => renderElement(rendered(tab, rows.find(row => row.name === name)!));
  const draft = render('Draft instructions with an agent');
  const general = render('General guidance');
  const meanings = render('Tag definitions');
  interface Field extends RenderElement { blur(): void; 'aria-invalid': string }
  const input = general.all('textarea')[0] as Field;
  const tags = meanings.all('textarea')[0] as Field;
  const preview = meanings.all('details').find(details => details.all('summary')[0]!.textContent === 'Preview instructions') as RenderElement & { toggle(): void };
  const flush = () => new Promise<void>(resolve => setImmediate(resolve));
  await flush();
  assert.equal(input.value, guidance);
  assert.equal(tags.value, definitions);
  assert.equal(saved.length, 0);
  await tab.setControlValue('maxTagsToAdd', 7);
  assert.equal(saved[0]?.guidance, guidance);
  assert.equal(saved[0]?.definitions, definitions);
  preview.open = true;
  preview.toggle();
  await flush();
  assert.match(preview.textContent, /Use durable topics\.\n\[\[Literal\]\]/);
  assert.match(preview.textContent, /book = Printed material/);
  await draft.all('button')[0]!.click!();
  assert.match(copied[0]!, /\[\[Rules#Topics\]\]/);
  assert.doesNotMatch(copied[0]!, /Printed material|Use durable topics/);
  note = note.replace('Printed material', 'Books and essays');
  preview.toggle();
  await flush();
  assert.match(preview.textContent, /Books and essays/);
  const edit = async (field: Field, value: string) => { await field.change!(value); field.blur(); await flush(); };
  await edit(input, '[[Typo]]');
  assert.equal(input['aria-invalid'], 'true');
  assert.match(general.textContent, /Couldn’t find “Typo”/);
  assert.doesNotMatch(preview.textContent, /Use durable topics/);
  assert.equal(saved.at(-1)?.guidance, '[[Typo]]');
  await edit(input, '\\[[Typo]]');
  assert.equal(input['aria-invalid'], 'false');
  assert.equal(saved.at(-1)?.guidance, '\\[[Typo]]');
  assert.equal(preview.all('pre')[0]!.textContent, '[[Typo]]');
  await edit(tags, '[[Rules#Topics]]');
  assert.equal(tags['aria-invalid'], 'true');
  assert.match(meanings.textContent, /Rules#Topics.*tag = meaning/);
  await edit(tags, 'plain prose');
  assert.equal(tags['aria-invalid'], 'true');
  await edit(tags, '[[Rules#Definitions]]');
  assert.equal(tags['aria-invalid'], 'false');
  note = 'a'.repeat(11000);
  await edit(input, '[[Rules]]');
  assert.match(general.textContent, /Long guidance/);
  assert.equal(input['aria-invalid'], 'false');
  note = '界'.repeat(10000);
  await edit(input, '[[Rules]]');
  assert.match(general.textContent, /too long to send/);
  assert.equal(input['aria-invalid'], 'true');
  await edit(input, '');
  assert.equal(input['aria-invalid'], 'false');
  assert.equal(saved.at(-1)?.guidance, '');
});

test('validation never puts the result of an older read back after the field changes', async () => {
  const { app, tab, items } = setup(true, 3, 'auto', true, { guidance: '[[Slow]]' });
  let done!: (body: string) => void;
  const pending = new Promise<string>(resolve => { done = resolve; });
  const file = { path: 'Slow.md', extension: 'md' };
  Object.assign(app.vault, { getMarkdownFiles: () => [file], getFileByPath: () => file, cachedRead: () => pending });
  const rows = items.find(row => row.name === 'Tagging instructions')!.items![0]!.items!;
  const element = renderElement(rendered(tab, rows.find(row => row.name === 'General guidance')!));
  const area = element.all('textarea')[0] as RenderElement & { blur(): void; 'aria-invalid': string };
  await new Promise(resolve => setImmediate(resolve));
  await area.change!('[[Missing]]');
  area.blur();
  await new Promise(resolve => setImmediate(resolve));
  done('Old guidance.');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(area['aria-invalid'], 'true');
  assert.match(element.textContent, /Couldn’t find “Missing”/);
});

test('the first visit leads with plain examples and keeps link syntax and preview out of the way', () => {
  const { items, tab } = setup(true);
  const page = items.find(entry => entry.name === 'Tagging instructions')!;
  const rows = page.items![0]!.items!;
  assert.deepEqual(rows.map(row => row.name), ['General guidance', 'Tag definitions', 'Draft instructions with an agent']);
  for (const row of [page, ...rows]) assert.doesNotMatch(String(row.desc), /wikilink|\[\[|linked notes/i);
  const editors = rows.slice(0, 2).map(row => renderElement(rendered(tab, row)));
  for (const row of editors) {
    const area = row.all('textarea')[0] as RenderElement & { placeholder: string };
    assert.ok(area.placeholder);
    assert.doesNotMatch(area.placeholder, /\[\[/);
  }
  const details = editors[1]!.all('details');
  assert.equal(details.length, 1);
  const [preview] = details;
  assert.equal(preview!.all('summary')[0]!.textContent, 'Preview instructions');
  assert.equal((preview as RenderElement & { hidden: boolean }).hidden, true);
});

test('instruction examples label empty fields and preserve highlight markup when used as definitions', async () => {
  const { items, tab, plugin } = setup(true);
  const rows = items.find(item => item.name === 'Tagging instructions')!.items![0]!.items!;
  const field = (name: string) => renderElement(rendered(tab, rows.find(row => row.name === name)!))
    .all('textarea')[0] as RenderElement & { placeholder: string };
  const guidance = field('General guidance');
  const definitions = field('Tag definitions');
  assert.match(guidance.placeholder, /^Example\nTag notes by what they’re about/);
  const [label, ...lines] = definitions.placeholder.split('\n');
  assert.equal(label, 'Examples');
  assert.deepEqual([...parseDefinitions(lines.join('\n'))], [
    ['sf', 'Science fiction. Skip references to San Francisco.'],
    ['highlights', 'Use only when the note contains a passage marked ==like this==.'],
  ]);
  assert.equal(guidance.value, '');
  assert.equal(definitions.value, '');
  await definitions.change!('#custom = My own rule');
  await definitions.change!('');
  const saved = persistedConfig(plugin.settings);
  assert.equal(saved.guidance, '');
  assert.equal(saved.definitions, '');
});
