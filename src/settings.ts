// Defines searchable native Obsidian settings for candidate coverage and tagging conventions.
import { type App, PluginSettingTab, SecretComponent, type Setting, SliderComponent, type SettingDefinitionItem } from 'obsidian';
import type TagMatchPlugin from './main.ts';
import { type Config, DEFAULTS, modelIdError, normalizeConfig, PROVIDER_NAMES } from './config.ts';
import { parseOnlyTags, type CandidatePool } from './core.ts';
import { inventory } from './vault.ts';
import { PROVIDERS, resolveProvider } from './provider.ts';
import { instructionSettingsPage } from './instruction-settings.ts';
import { cliSettingsPage } from './cli-settings.ts';
import { settingsSelection, VocabularyModal } from './vault-tags.ts';

type SettingKey = keyof Config;
const modelProvider = (key: string) => PROVIDER_NAMES.find(name => PROVIDERS[name].modelField === key);
const modelOverrideError = (provider: Config['provider'], value: string) =>
  value.trim() ? modelIdError(provider, value) : undefined;
type SelectionDisplayKind = 'default' | 'percentage' | 'number' | 'mix' | 'mix-left' | 'mix-right' | 'summary';
const selectionDisplayClass = (kind: SelectionDisplayKind) => `tag-match-selection-${kind}`;

export class TagMatchSettingsTab extends PluginSettingTab {
  private plugin: TagMatchPlugin;
  private cliState = { installCopied: false, confirmedUntil: 0 };
  private discardingEdit = false;
  private selectionDisplays: { element: HTMLElement; kind: SelectionDisplayKind }[] = [];
  constructor(app: App, plugin: TagMatchPlugin) { super(app, plugin); this.plugin = plugin; }

  getControlValue(key: string): unknown {
    const value = this.plugin.settings[key as SettingKey];
    const provider = modelProvider(key);
    // The input shows only an override. Analysis and the summary use the effective model.
    return provider && value === DEFAULTS[PROVIDERS[provider].modelField] ? '' : value;
  }

  async setControlValue(key: string, value: unknown) {
    if (this.discardingEdit) return;
    const provider = modelProvider(key);
    if (provider && (typeof value !== 'string' || modelOverrideError(provider, value))) return;
    this.plugin.settings = normalizeConfig({ ...this.plugin.settings, [key]: value });
    await this.plugin.saveSettings();
    if (['poolMode', 'poolPercent', 'poolCount', 'minimumUses', 'mostUsedPercent', 'onlyTags', 'excludedTags'].includes(key)) {
      this.refreshSelectionDisplays(); this.refreshDomState();
    } else this.update();
  }

  // Shows settings that were reloaded from disk. Obsidian does not redraw a focused control, and leaving it would save its old value.
  async showReloadedSettings() {
    const focused = this.containerEl.ownerDocument.activeElement as HTMLElement | null;
    // The instruction editors redraw even in focus and save each keystroke, so typing there can continue.
    if (focused && this.containerEl.contains(focused) && !focused.closest('.tag-match-instruction-editor')) {
      this.discardingEdit = true;
      try {
        focused.blur();
        // A number field awaits validation before saving, so its save arrives after blur returns.
        await new Promise(resolve => { window.setTimeout(resolve, 0); });
      } finally { this.discardingEdit = false; }
    }
    this.update();
  }

  private registerSelectionDisplay(element: HTMLElement, kind: SelectionDisplayKind, selection?: CandidatePool) {
    this.selectionDisplays.push({ element, kind });
    if (selection) this.renderSelectionDisplay(element, kind, selection);
  }

  private renderSelectionDisplay(element: HTMLElement, kind: SelectionDisplayKind, selection: CandidatePool) {
    const strong = (element: HTMLElement, text: string) => element.createEl('strong', { text });
    element.empty();
    if (kind === 'default' || kind === 'percentage' || kind === 'number') {
      if (kind === 'percentage') {
        strong(element, `${this.plugin.settings.poolPercent}%`); element.appendText(' · ');
      }
      const total = selection.eligible.toLocaleString();
      const noun = selection.eligible === 1 ? 'tag' : 'tags';
      if (selection.tags.length === selection.eligible) {
        if (selection.eligible > 1) element.appendText('All ');
        strong(element, total); element.appendText(` eligible ${noun}`);
      } else {
        strong(element, selection.tags.length.toLocaleString()); element.appendText(` of ${total} eligible ${noun}`);
      }
      if (kind === 'default') element.appendText('. The default is 250 tags or 20%, whichever is greater.');
    } else if (kind === 'mix') {
      strong(element, selection.tags.length.toLocaleString()); element.appendText(' tags = ');
      strong(element, selection.frequent.toLocaleString()); element.appendText(' most used + ');
      strong(element, selection.discovery.toLocaleString()); element.appendText(' sampled');
    } else if (kind === 'mix-left') element.setText(`Most used ${this.plugin.settings.mostUsedPercent}%`);
    else if (kind === 'mix-right') element.setText(`${100 - this.plugin.settings.mostUsedPercent}% Sampled`);
    else if (this.plugin.settings.poolMode === 'specific') {
      strong(element, selection.tags.length.toLocaleString()); element.appendText(` specified ${selection.tags.length === 1 ? 'tag' : 'tags'} to consider.`);
    } else if (this.plugin.settings.poolMode === 'all') {
      strong(element, selection.tags.length.toLocaleString()); element.appendText(' tags to consider.');
    } else if (this.plugin.settings.poolMode === 'minimum') {
      strong(element, selection.tags.length.toLocaleString()); element.appendText(' tags to consider. Each meets the minimum use count.');
    }
  }

  private refreshSelectionDisplays() {
    const selection = settingsSelection(inventory(this.app), this.plugin.settings);
    const displays = [...this.selectionDisplays];
    for (const kind of ['default', 'percentage', 'number', 'mix', 'mix-left', 'mix-right', 'summary'] as const) {
      const rendered = Array.from(this.containerEl.querySelectorAll<HTMLElement>(`.${selectionDisplayClass(kind)}`));
      for (const element of rendered) {
        if (!displays.some(display => display.element === element)) displays.push({ element, kind });
      }
    }
    for (const display of displays) this.renderSelectionDisplay(display.element, display.kind, selection);
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    this.selectionDisplays = [];
    const textLimit = this.plugin.settings.maxBodyChars;
    const wordEstimate = (charactersPerWord: number) =>
      (Math.round(textLimit / charactersPerWord / 10) * 10).toLocaleString();
    const provider = resolveProvider(this.plugin.settings);
    const selection = settingsSelection(inventory(this.app), this.plugin.settings);
    const liveDescription = (kind: SelectionDisplayKind) => {
      const fragment = createFragment(); const element = fragment.createSpan({ cls: selectionDisplayClass(kind) });
      this.registerSelectionDisplay(element, kind, selection); return fragment;
    };
    const defaultSelection = liveDescription('default');
    const percentageSize = liveDescription('percentage');
    const numberedSize = liveDescription('number');
    const mixCount = liveDescription('mix');
    const providerUrl = PROVIDERS[this.plugin.settings.provider].site;
    const intro = createFragment();
    intro.createEl('p', { text: 'Use the command palette or assign hotkeys to:' });
    const commands = intro.createEl('ul');
    const review = commands.createEl('li');
    review.createEl('strong', { text: 'Suggest tags for current note…' });
    review.appendText(' — Choose which matches to add.');
    const apply = commands.createEl('li');
    apply.createEl('strong', { text: 'Match and add tags to current note' });
    apply.appendText(' — Add the top matches right away, using the limits under “Recommended tags” below.');
    const bulk = commands.createEl('li');
    bulk.createEl('strong', { text: 'Match tags to multiple notes…' });
    bulk.appendText(' — Choose notes or folders in the file tree. Also available from the file explorer’s context menu.');
    const disclosure = intro.createEl('p');
    disclosure.appendText('Analysis sends note content, tags, and tagging instructions to ');
    disclosure.createEl('a', { text: provider.label, attr: { href: providerUrl } });
    disclosure.appendText(modelIdError(provider.name, provider.model)
      ? '. Enter a valid model ID below before running an analysis.'
      : ` using ${provider.model}.`);
    const modelDescription = (label: string, href: string) => {
      const fragment = createFragment();
      fragment.appendText('Leave blank for the default or enter a ');
      fragment.createEl('a', { text: `supported ${label} model ID`, attr: { href } });
      fragment.appendText('.');
      return fragment;
    };
    const secretDescription = (id: string, providerName: string) => id && !this.app.secretStorage.getSecret(id)?.trim()
      ? `Key missing on this device. Select the Obsidian Secret that holds your ${providerName} key, or create one.`
      : id ? 'Your key and this selection stay on this device.'
        : `Choose an Obsidian Secret for ${providerName}. Your key and this selection stay on this device.`;
    const development = this.plugin.manifest.id === 'tag-match-dev';
    return [
      { name: development ? 'Tag Match Dev' : 'Tag Match', desc: intro },
      { type: 'group', heading: 'Setup', items: [
        { name: 'Tag matching provider', desc: 'Choose the service Tag Match uses to score tags.',
          aliases: ['Connection provider', 'Connection and agents', 'AI provider'],
          control: { type: 'dropdown', key: 'provider', options: Object.fromEntries(PROVIDER_NAMES.map(name => [name, PROVIDERS[name].label])) } },
        ...PROVIDER_NAMES.flatMap(name => {
          const spec = PROVIDERS[name];
          const visible = () => this.plugin.settings.provider === name;
          return [
            { name: `${spec.label} API key`, desc: secretDescription(this.plugin.settings[spec.secretField], spec.label),
              visible, aliases: ['credential', 'token'], render: (setting: Setting) => {
                new SecretComponent(this.app, setting.controlEl).setValue(this.plugin.settings[spec.secretField]).onChange(async (value: string | null) => {
                  await this.plugin.linkKey(name, value);
                  setting.setDesc(secretDescription(this.plugin.settings[spec.secretField], spec.label));
                });
              } },
            { name: `${spec.label} model`, desc: modelDescription(spec.label, spec.modelsUrl), visible,
              control: { type: 'text' as const, key: spec.modelField, placeholder: DEFAULTS[spec.modelField],
                validate: (value: string) => modelOverrideError(name, value) } },
          ];
        }),
        cliSettingsPage(this.app, this.plugin, () => this.update(), this.cliState),
      ] },
      { type: 'group', heading: 'Tags to consider', items: [
        { name: 'Selection method', desc: 'How Tag Match picks the tags it scores for each note.',
          aliases: ['tags to consider', 'candidate pool'], control: { type: 'dropdown', key: 'poolMode', options: {
            auto: 'Default', all: 'All tags', percent: 'Percentage', count: 'Number', specific: 'Only these tags',
            ...(this.plugin.settings.poolMode === 'minimum' ? { minimum: 'Tags used at least X times' } : {}),
          } } },
        { name: 'Tags', desc: 'List tags on separate lines or separated by commas; they can be new tags. Replaces vault selection and exclusions.',
          visible: () => this.plugin.settings.poolMode === 'specific',
          aliases: ['allowed tags', 'specific tag set'], control: { type: 'textarea', key: 'onlyTags', rows: 3,
            placeholder: 'research, writing', validate: value => { try {
              return parseOnlyTags(value).length ? undefined : 'Enter at least one tag.';
            } catch (error) { return error instanceof Error ? error.message : 'Enter valid tag names.'; } } } },
        { name: 'Default selection', desc: defaultSelection,
          visible: () => this.plugin.settings.poolMode === 'auto' },
        { name: 'Selection size', desc: percentageSize,
          visible: () => this.plugin.settings.poolMode === 'percent',
          control: { type: 'slider', key: 'poolPercent', min: 1, max: 100, step: 1, displayFormat: value => `${value}%` } },
        { name: 'Selection size', desc: numberedSize,
          visible: () => this.plugin.settings.poolMode === 'count',
          control: { type: 'number', key: 'poolCount', min: 1, max: 1_000_000, step: 1,
            validate: value => Number.isInteger(value) && value >= 1 && value <= 1_000_000 ? undefined : 'Enter a whole number from 1 to 1,000,000.' } },
        { name: 'Minimum uses', desc: 'Includes tags with at least this many uses.',
          visible: () => this.plugin.settings.poolMode === 'minimum',
          control: { type: 'number', key: 'minimumUses', min: 1, max: 1_000_000, step: 1,
            validate: value => Number.isInteger(value) && value >= 1 && value <= 1_000_000 ? undefined : 'Enter a whole number from 1 to 1,000,000.' } },
        { name: 'Selection mix',
          desc: mixCount,
          visible: () => ['auto', 'percent', 'count'].includes(this.plugin.settings.poolMode),
          aliases: ['Share from most-used tags'], render: setting => {
            const balance = setting.controlEl.createDiv('tag-match-selection-balance');
            const left = balance.createSpan({ cls: selectionDisplayClass('mix-left'), text: `Most used ${this.plugin.settings.mostUsedPercent}%` });
            this.registerSelectionDisplay(left, 'mix-left');
            new SliderComponent(balance).setLimits(0, 100, 1).setValue(this.plugin.settings.mostUsedPercent)
              .setDisplayFormat(() => '').onChange(async value => {
                this.plugin.settings = normalizeConfig({ ...this.plugin.settings, mostUsedPercent: value });
                await this.plugin.saveSettings(); this.refreshSelectionDisplays();
              }).then(slider => slider.sliderEl.setAttr('aria-label', 'Most-used share of selection'));
            const right = balance.createSpan({ cls: selectionDisplayClass('mix-right'), text: `${100 - this.plugin.settings.mostUsedPercent}% Sampled` });
            this.registerSelectionDisplay(right, 'mix-right');
          } },
        { name: 'Selection summary', desc: 'Shows how many vault tags this selection includes.', aliases: ['candidate coverage'], render: setting => {
          const description = createFragment();
          if (this.plugin.settings.poolMode === 'specific') {
            description.createEl('strong', { text: selection.tags.length.toLocaleString() });
            description.appendText(` specified ${selection.tags.length === 1 ? 'tag' : 'tags'} to consider. `);
          } else if (this.plugin.settings.poolMode === 'all') {
            description.createEl('strong', { text: selection.tags.length.toLocaleString() });
            description.appendText(' tags to consider. ');
          } else if (this.plugin.settings.poolMode === 'minimum') {
            description.createEl('strong', { text: selection.tags.length.toLocaleString() });
            description.appendText(' tags to consider. Each meets the minimum use count. ');
          }
          setting.setDesc(description); setting.descEl.addClass(selectionDisplayClass('summary'));
          this.registerSelectionDisplay(setting.descEl, 'summary');
        }, visible: () => this.plugin.settings.poolMode === 'specific' || ['all', 'minimum'].includes(this.plugin.settings.poolMode) },
        { name: 'Excluded tags', visible: () => this.plugin.settings.poolMode !== 'specific', desc: 'One tag per line or separated by commas. “work” excludes #work only. “work/*” also excludes descendants such as #work/project.',
          aliases: ['branches'], control: { type: 'textarea', key: 'excludedTags', rows: 5,
            placeholder: 'admin\nwork/*' } },
        { name: 'Browse vault tags', desc: 'See how often you use each tag and how Tag Match selects it.',
          action: () => new VocabularyModal(this.app, this.plugin.settings).open() },
      ] },
      { type: 'group', heading: 'Recommended tags', items: [
        { name: 'Maximum tags to add', desc: 'Limits tags preselected for review and added by quick apply. You can manually choose more.',
          aliases: ['maximum tags to add'], control: { type: 'number', key: 'maxTagsToAdd', min: 1, max: 1000, step: 1,
            validate: value => Number.isInteger(value) && value >= 1 && value <= 1000 ? undefined : 'Enter a whole number from 1 to 1,000.' } },
        { name: 'Minimum match score', desc: 'Applies to preselected and directly added tags.',
          aliases: ['Preselect threshold', 'suggestion threshold'], control: { type: 'slider', key: 'minProbability', min: 0, max: 1, step: 0.01,
            displayFormat: value => `${Math.round(value * 100)}%` } },
        { name: 'Skip short notes', desc: 'Quick apply and bulk tagging skip notes with little text in their description and body, so tags are never added from a title alone. Analyze those notes to review their suggestions.',
          aliases: ['thin notes', 'minimum words'], control: { type: 'toggle', key: 'skipShortNotes' } },
        { name: 'Minimum words', desc: 'Notes with fewer words in their description and body are skipped.',
          visible: () => this.plugin.settings.skipShortNotes,
          aliases: ['short note length'], control: { type: 'number', key: 'minNoteWords', min: 1, max: 100000, step: 1,
            validate: value => Number.isInteger(value) && value >= 1 && value <= 100000 ? undefined : 'Enter a whole number from 1 to 100,000.' } },
      ] },
      { type: 'group', heading: 'How the model evaluates tags', items: [
        instructionSettingsPage(this.app, this.plugin),
        { name: 'Note text limit', desc: `${textLimit.toLocaleString()} characters · roughly ${wordEstimate(6.4)}–${wordEstimate(16 / 3)} English words. For longer notes, Tag Match sends excerpts from the beginning, middle, and end.`,
          aliases: ['note body characters'], control: { type: 'number', key: 'maxBodyChars', min: 200, max: 24000, step: 1,
            validate: value => Number.isInteger(value) && value >= 200 && value <= 24000 ? undefined : 'Enter a whole number from 200 to 24,000.' } },
      ] },
      { type: 'group', items: [
        { name: 'Created by Nathan Cheng', aliases: ['About', 'More tools', 'Buy me a coffee'],
          desc: `Version ${this.plugin.manifest.version}${development ? ` · Development build ${this.plugin.buildIdentifier || 'unknown'}` : ''}`,
          render: setting => {
            setting.setClass('tag-match-setting-centered');
            setting.addButton(button => button.setButtonText('More tools').onClick(() => {
              activeWindow.open('https://thirdwind.fyi/');
            }));
            setting.addButton(button => button.setButtonText('Buy me a coffee').onClick(() => {
              activeWindow.open('https://buymeacoffee.com/nthnwei');
            }));
          } },
        { name: 'Feedback', render: setting => {
          setting.setClass('tag-match-setting-centered');
          setting.addButton(button => button.setButtonText('Report issue').onClick(() => {
            activeWindow.open('https://github.com/nweii/tag-match/issues');
          }));
        } },
      ] },
    ];
  }
}
