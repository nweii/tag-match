// Only look up visible Markdown notes under the vault associated with the plugin configuration.
import { readdir, readFile, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { InstructionVault } from '../../src/instructions.ts';
import { vaultDirectory } from './credentials.ts';

export function cliInstructionVault(configPath: string): InstructionVault {
  const base = vaultDirectory(configPath);
  const root = async () => {
    if (!base || base === dirname(base)) throw new Error('To use linked instructions, pass the plugin’s data.json inside your vault with --config.');
    return realpath(base);
  };
  return {
    async paths() {
      const vault = await root();
      const configDir = resolve(configPath).split(sep).at(-4);
      const files: string[] = [];
      const folders = [''];
      for (const folder of folders) {
        for (const entry of await readdir(join(vault, folder), { withFileTypes: true })) {
          if (entry.name.startsWith('.') || entry.isSymbolicLink() || (!folder && entry.name === configDir)) continue;
          const path = folder ? `${folder}/${entry.name}` : entry.name;
          if (entry.isDirectory()) folders.push(path);
          else if (entry.isFile() && /\.md$/i.test(entry.name)) files.push(path);
        }
      }
      return files;
    },
    async read(path) {
      const vault = await root();
      const file = await realpath(resolve(vault, path));
      const local = relative(vault, file);
      if (isAbsolute(local) || local.startsWith('..' + sep) || !/\.md$/i.test(local)) throw new Error('Invalid linked note path.');
      return readFile(file, 'utf8');
    },
  };
}
