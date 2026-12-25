// Resolves provider credentials without exposing their values through saved plugin data or process arguments.
import { spawn } from 'node:child_process';
import { basename, dirname, resolve, sep } from 'node:path';
import type { Config } from '../../src/config.ts';
import { PROVIDERS } from '../../src/provider.ts';
import { keyLinksStorageKey } from '../../src/secret-storage.ts';

export type CredentialProvider = Config['provider'];
const details = (provider: CredentialProvider) => {
  const spec = PROVIDERS[provider];
  return { label: spec.label, key: spec.keyField, reference: spec.secretField, env: spec.env };
};

export function vaultDirectory(configPath: string): string | null {
  const absolute = resolve(configPath); const parts = absolute.split(sep);
  if (parts.at(-1) !== 'data.json' || parts.at(-3) !== 'plugins') return null;
  return dirname(dirname(dirname(dirname(absolute))));
}

type Runner = (command: string, args: string[], options: { cwd: string }) => Promise<{ stdout: string }>;
const run: Runner = (command, args, options) => new Promise((resolveRun, reject) => {
  const child = spawn(command, args, { cwd: options.cwd, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = ''; const timer = setTimeout(() => child.kill(), 10_000);
  child.stdout.setEncoding('utf8').on('data', chunk => {
    if (stdout.length < 64_000) stdout += String(chunk).slice(0, 64_000 - stdout.length);
  });
  child.stderr.resume();
  child.on('error', reject);
  child.on('close', code => {
    clearTimeout(timer);
    code === 0 ? resolveRun({ stdout }) : reject(new Error(`Obsidian CLI exited with code ${code}.`));
  });
});

export async function resolveCliCredential(config: Config, configPath: string,
  environment: Record<string, string | undefined> = process.env, runner: Runner = run): Promise<Config> {
  const item = details(config.provider); const envKey = environment[item.env]?.trim();
  if (envKey) return { ...config, [item.key]: envKey };
  if (config[item.key]) return config;
  const cwd = vaultDirectory(configPath);
  if (!cwd) throw new Error(`Set ${item.env}, or use a Tag Match config inside a vault with a saved Obsidian Secret.`);
  // The link lives in this device's Obsidian storage. The one in data.json applies only until this device has its own.
  const storageKey = JSON.stringify(keyLinksStorageKey(basename(dirname(resolve(configPath)))));
  const link = `app.loadLocalStorage(${storageKey})?.${item.reference}??${JSON.stringify(config[item.reference])}`;
  const expression = `(id=>JSON.stringify({tagMatchVault:app.vault.adapter.getBasePath(),tagMatchSecret:id?app.secretStorage.getSecret(id):null}))(${link})`;
  let stdout: string;
  try { ({ stdout } = await runner('obsidian', ['eval', `code=${expression}`], { cwd })); }
  catch { throw new Error(`Could not read the saved Obsidian Secret. Open Obsidian for this vault or set ${item.env}.`); }
  const match = stdout.match(/\{\s*"tagMatchVault"\s*:\s*"(?:\\.|[^"\\])*"\s*,\s*"tagMatchSecret"\s*:\s*(?:"(?:\\.|[^"\\])*"|null)\s*\}/g)?.at(-1);
  if (!match) throw new Error(`Obsidian did not return the saved secret. Set ${item.env} and try again.`);
  const result = JSON.parse(match) as { tagMatchVault: string; tagMatchSecret: string | null };
  if (resolve(result.tagMatchVault) !== resolve(cwd)) throw new Error('Obsidian opened a different vault. Open the configured vault and try again.');
  const value = result.tagMatchSecret?.trim();
  if (!value) throw new Error(`No ${item.label} key is selected on this device. Select one in Tag Match settings or set ${item.env}.`);
  return { ...config, [item.key]: value };
}
