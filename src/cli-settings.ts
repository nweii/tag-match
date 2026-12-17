// Desktop CLI setup, updates and the prompt for an agent share a settings subpage.
import { type App, ButtonComponent, FileSystemAdapter, Notice, Platform, setIcon, type Setting,
  type SettingDefinitionPage, type SettingGroupItem } from 'obsidian';
import { type AgentCliStatus, buildAgentInstruction, compareVersions, resolveAgentSetup } from './agent-instruction.ts';
import type TagMatchPlugin from './main.ts';

function hasCliUpdate(status: AgentCliStatus, version: string): boolean {
  return status.kind === 'different' && !!status.version && (compareVersions(status.version, version) ?? 1) <= 0;
}

export function notifyCliUpdate(plugin: TagMatchPlugin, identity: string): void {
  const { app, manifest, agentCliStatus } = plugin;
  if (manifest.id !== 'tag-match' || !hasCliUpdate(agentCliStatus, manifest.version)) return;
  const key = 'tag-match-cli-update-notified';
  try {
    if (app.loadLocalStorage(key) === identity) return;
    new Notice('Tag Match CLI update available. Open the command-line interface in Tag Match settings to get the latest features and fixes.', 12000);
    app.saveLocalStorage(key, identity);
  } catch { /* Settings still show the update if device storage is unavailable. */ }
}

function disclosure(setting: Setting, label: string, cls: string) {
  const details = setting.descEl.createEl('details', { cls: `tag-match-disclosure ${cls}` });
  details.createEl('summary', { text: label });
  return details;
}

function terminalName() {
  return Platform.isWin ? 'PowerShell' : Platform.isMacOS ? 'Terminal' : 'a terminal';
}

function addCommand(setting: Setting, command: string, action: 'install' | 'update' | 'reinstall', onCopied?: () => void) {
  const preview = disclosure(setting, 'Preview command', 'tag-match-cli-preview');
  preview.createEl('code', { text: command });
  const label = { install: 'Install', update: 'Update', reinstall: 'Reinstall' }[action];
  const purpose = action === 'update' ? 'install the update' : `${action} the CLI`;
  setting.addButton(button => button.setButtonText(`Copy ${action} command`).onClick(async () => {
    try {
      await activeWindow.navigator.clipboard.writeText(command);
    } catch {
      preview.open = true;
      new Notice('Could not copy the command. Copy it from the preview.');
      return;
    }
    new Notice(`${label} command copied. Paste it into ${terminalName()} and press Enter to ${purpose}.`, 8000);
    onCopied?.();
  }));
}

function addRequirements(container: HTMLElement) {
  const list = container.createEl('ul', { cls: 'tag-match-cli-requirements' });
  list.createEl('li', { text: 'Install Node.js 22 or later.' });
  list.createEl('li', { text: 'To use your API key from Obsidian Secrets, enable Obsidian’s command-line interface and keep this vault open.' });
  container.createEl('p', { text: 'To use the CLI with Obsidian closed, supply your API key through an environment variable.' });
}

function addRefresh(setting: Setting, plugin: TagMatchPlugin, changed: () => void, confirmedUntil: number) {
  const version = setting.controlEl.createSpan({ cls: 'tag-match-cli-version' });
  const feedback = version.createSpan({ cls: 'tag-match-cli-status', attr: { role: 'status' } });
  const status = plugin.agentCliStatus;
  if (status.kind !== 'missing' && status.version) version.appendText(status.version);
  const label = 'Check CLI status';
  const check = new ButtonComponent(version).setTooltip(label);
  check.buttonEl.addClass('tag-match-cli-refresh');
  check.buttonEl.setAttr('aria-label', label);
  setIcon(check.buttonEl, 'refresh-cw');
  let timeout: number | undefined;
  const show = (message: string, duration: number) => {
    feedback.setText(message);
    timeout = window.setTimeout(() => feedback.setText(''), duration);
  };
  const remaining = confirmedUntil - Date.now();
  if (remaining > 0 && status.kind === 'current') show('CLI up to date', remaining);
  check.onClick(async () => {
    if (timeout !== undefined) window.clearTimeout(timeout);
    check.setDisabled(true);
    feedback.setText('Checking…');
    try {
      await plugin.refreshAgentCliStatus();
      const next = plugin.agentCliStatus;
      if (status.kind !== next.kind || (status.kind !== 'missing' && next.kind !== 'missing' && status.version !== next.version)) {
        changed();
      } else {
        show(next.kind === 'current' ? 'CLI up to date' : next.kind === 'missing' ? 'CLI not found' : 'Checked', 3500);
      }
    } catch {
      show('Check failed', 3500);
    } finally {
      check.setDisabled(false);
    }
  });
  return () => { if (timeout !== undefined) window.clearTimeout(timeout); };
}

function watchInstallation(row: HTMLElement, plugin: TagMatchPlugin, changed: () => void) {
  let active = true;
  let win: Window | undefined;
  const check = async () => {
    try {
      await plugin.refreshAgentCliStatus();
    } catch { return; } // A later focus or manual check can retry.
    if (active && plugin.agentCliStatus.kind !== 'missing') changed();
  };
  const onFocus = () => { void check(); };
  // Obsidian moves the row into the settings window after rendering it.
  queueMicrotask(() => {
    if (!active) return;
    win = row.win;
    win.addEventListener('focus', onFocus);
    onFocus();
  });
  return () => { active = false; win?.removeEventListener('focus', onFocus); };
}

interface CliPageState { installCopied: boolean; confirmedUntil: number }

export function cliSettingsPage(app: App, plugin: TagMatchPlugin, changed: () => void, state: CliPageState): SettingDefinitionPage {
  const { manifest, agentCliStatus: status } = plugin;
  const base = Platform.isDesktop && app.vault.adapter instanceof FileSystemAdapter ? app.vault.adapter.getBasePath() : null;
  const setup = resolveAgentSetup(Platform.isDesktop, base, app.vault.configDir, manifest.id, manifest.version, Platform.isWin);
  const name = 'Command-line interface';
  const intro = 'Use Tag Match from a terminal, in scripts, or with AI agents.';
  if (!setup) return { type: 'page', name, desc: 'Available on desktop.', items: [
    { name: 'Tag Match CLI', desc: 'The CLI requires Node.js 22 or later and a terminal on a desktop computer.' },
  ] };

  const development = manifest.id === 'tag-match-dev';
  const installed = status.kind !== 'missing';
  if (installed) state.installCopied = false;
  const confirm = () => { state.confirmedUntil = Date.now() + 3500; changed(); };
  let revealRefresh: (() => void) | undefined;
  const update = !development && hasCliUpdate(status, manifest.version);
  const uncertain = status.kind === 'unknown' || (status.kind === 'different' && !update);
  const updateTitle = `Update available (${manifest.version})`;
  const rows: SettingGroupItem[] = [{
    name: 'Tag Match CLI', aliases: ['Install', 'Setup requirements', 'CLI location'],
    desc: installed ? intro : 'Run Tag Match from a terminal, automate tagging with scripts, or ask an AI agent to help you tag notes.',
    render: setting => {
      setting.settingEl.addClass('tag-match-cli-row');
      if (installed) {
        addRequirements(disclosure(setting, 'Setup requirements', 'tag-match-cli-setup'));
        disclosure(setting, 'CLI location', 'tag-match-cli-location').createEl('code', { text: setup.cliPath });
      } else {
        setting.descEl.createEl('p', { text: 'For example, ask an agent to suggest tags for a folder of notes and apply only the ones you approve.' });
        setting.descEl.createEl('p', { text: 'The CLI uses the provider, model, and tagging preferences you’ve set in Obsidian.' });
        setting.descEl.createEl('a', { text: 'Learn more', attr: {
          href: 'https://github.com/nweii/tag-match/blob/main/docs/agent-cli.md',
          'aria-label': 'Learn more about the Tag Match CLI',
        } });
      }
      if (installed) return addRefresh(setting, plugin, confirm, state.confirmedUntil);
      let removeRefresh: (() => void) | undefined;
      revealRefresh = () => { removeRefresh ??= addRefresh(setting, plugin, confirm, 0); };
      if (state.installCopied) revealRefresh();
      const stop = watchInstallation(setting.settingEl, plugin, changed);
      return () => { stop(); removeRefresh?.(); revealRefresh = undefined; };
    },
  }];

  if (!installed) {
    rows.push({ name: 'Setup requirements', render: setting => {
      setting.settingEl.addClass('tag-match-cli-row');
      addRequirements(setting.descEl);
    } });
  }
  if (development && status.kind !== 'current') {
    rows.push({ name: 'Development CLI', desc: 'Install the matching CLI with the development build installer.' });
  } else if (!installed) {
    rows.push({ name: 'Install Tag Match CLI', aliases: ['Copy install command'],
      desc: `Paste the command into ${terminalName()} and press Enter to install the CLI.`,
      render: setting => {
        setting.settingEl.addClass('tag-match-cli-row');
        addCommand(setting, setup.installCommand, 'install', () => {
          state.installCopied = true;
          revealRefresh?.();
        });
      } });
  } else if (update) {
    rows.push({ name: updateTitle, aliases: ['Copy update command'],
      desc: 'Updating the plugin in Obsidian leaves the CLI unchanged. Update it separately to get the latest features and fixes.',
      render: setting => {
        setting.settingEl.addClass('tag-match-cli-row');
        setting.nameEl.addClass('tag-match-cli-update');
        addCommand(setting, setup.installCommand, 'update');
      } });
  } else if (status.kind === 'newer') {
    rows.push({ name: 'Newer CLI installed', desc: `The installed CLI is newer than Tag Match ${manifest.version}.` });
  } else if (uncertain) {
    rows.push({ name: 'Compatibility unknown', desc: 'Tag Match can’t verify that the installed CLI matches this plugin.',
      render: setting => {
        if (status.version && (compareVersions(status.version, manifest.version) ?? 1) <= 0) {
          setting.settingEl.addClass('tag-match-cli-row');
          addCommand(setting, setup.installCommand, 'reinstall');
        }
      } });
  }
  if (installed) {
    rows.push({ name: 'Agent instructions', aliases: ['Copy agent prompt'],
      desc: 'Paste this prompt into your agent’s chat to show it how to use Tag Match.',
      render: setting => {
        setting.settingEl.addClass('tag-match-cli-row');
        setting.addButton(button => button.setButtonText('Copy agent prompt').onClick(async () => {
          try {
            await activeWindow.navigator.clipboard.writeText(buildAgentInstruction(setup.guidePath));
            new Notice('Agent prompt copied. Paste it into your agent’s chat.');
          } catch { new Notice('Could not copy the agent prompt.'); }
        }));
      } });
  }
  const entryDescription = createFragment();
  if (update) entryDescription.createSpan({ cls: 'tag-match-cli-update', text: updateTitle });
  else entryDescription.appendText(intro);
  return { type: 'page', name, desc: entryDescription,
    displayValue: installed ? status.version ?? '' : 'Not installed',
    items: [{ type: 'group', cls: 'tag-match-cli-group', items: rows }] };
}
