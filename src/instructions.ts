// Resolve explicitly linked instructions once per run, identically in the plugin and CLI.
import type { Config } from './config.ts';
import { parseDefinitions } from './core.ts';
import { splitDocument } from './document.ts';

export type InstructionField = 'guidance' | 'definitions';

export interface InstructionVault {
  paths(): string[] | Promise<string[]>;
  read(path: string): Promise<string>;
}

const key = (value: string) => value.normalize('NFC').toLowerCase();
const linkLine = /^!?\[\[([^[\]]+)\]\]$/;

export function includesNote(text: string): boolean {
  return text.split(/\r?\n/).some(line => linkLine.test(line.trim()));
}

export function hasInstructionSyntax(text: string): boolean {
  return /^[ \t]*!?\[\[|\\!?\[\[/m.test(text);
}

// Use the same Markdown boundaries on desktop, mobile and in a closed vault.
// A section ends at the next heading of the same or a shallower level.
function section(body: string, heading: string, target: string): string {
  const lines = body.split(/\r?\n/);
  let fence = '';
  let start = -1;
  let end = lines.length;
  let level = 0;
  for (const [i, line] of lines.entries()) {
    if (fence) {
      if (line.trim().startsWith(fence) && line.trim().split('').every(c => c === fence[0])) fence = '';
      continue;
    }
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (marker) { fence = marker[1]!; continue; }
    const title = /^ {0,3}(#{1,6})(?:\s+|$)(.*)$/.exec(line);
    if (!title) continue;
    if (start >= 0 && title[1]!.length <= level && end === lines.length) end = i;
    if (key(title[2]!.replace(/\s+#+\s*$/, '').trim()) !== key(heading)) continue;
    if (start >= 0) throw new Error(`More than one heading matches “${target}”. Give the section a unique heading.`);
    start = i + 1;
    level = title[1]!.length;
  }
  if (start < 0) throw new Error(`Couldn’t find the heading in “${target}”. Check its spelling.`);
  return lines.slice(start, end).join('\n');
}

export function instructionReader(vault: InstructionVault) {
  const bodies = new Map<string, string>();
  let paths: string[] | undefined;
  async function include(target: string): Promise<string> {
    const [note, ...parts] = target.split('#');
    const name = note!.trim().replace(/\.md$/i, '');
    const heading = parts.join('#').trim();
    if (!name || /[\\|:]/.test(name) || name.replace(/^\.\//, '').split('/').some(part => !part || part.startsWith('.'))
      || (parts.length && (!heading || heading.startsWith('^')))) {
      throw new Error(`Check “${target}”. Use [[Note]] or [[Folder/Note#Heading]].`);
    }
    const file = key(name.replace(/^\.\//, '') + '.md');
    const qualified = name.includes('/');
    paths ??= await vault.paths();
    const matches = paths.filter(path => key(qualified ? path : path.split('/').at(-1)!) === file);
    if (!matches.length) throw new Error(`Couldn’t find “${name}”. Check the note name or folder path.`);
    if (matches.length > 1) throw new Error(`More than one note matches “${name}”. Include the folder path.`);
    const path = matches[0]!;
    let body = bodies.get(path);
    if (body === undefined) {
      let content: string;
      try { content = await vault.read(path); }
      catch { throw new Error(`Couldn’t read “${name}”. Check that the note is available on this device.`); }
      const source = splitDocument(content);
      if (source.frontmatter === null && /^\uFEFF?---[ \t]*\r?\n/.test(content)) {
        throw new Error(`Check the frontmatter in “${name}” before using it for tagging.`);
      }
      body = source.body.replace(/^\uFEFF/, '');
      bodies.set(path, body);
    }
    const text = (heading ? section(body, heading, target) : body).trim();
    if (!text) throw new Error(`“${target}” is empty. Add instructions or remove the link.`);
    return text;
  }

  return async (config: Config, field: InstructionField): Promise<string> => {
    const raw = config[field];
    if (!hasInstructionSyntax(raw)) return raw;
    const output: string[] = [];
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      const ref = linkLine.exec(trimmed);
      if (!ref) {
        if (/^!?\[\[/.test(trimmed) && (!trimmed.includes(']]') || /^!?\[\[\s*\]\]$/.test(trimmed))) {
          throw new Error('Use one complete link per line, such as [[Note]] or [[Note#Heading]].');
        }
        // Only remove the escape in the resolved copy. Even an escaped standalone link skips lookup.
        output.push(line.replace(/\\(?=!?\[\[)/g, ''));
        continue;
      }
      const target = ref[1]!.trim();
      const text = await include(target);
      if (field === 'definitions') {
        try { parseDefinitions(text); }
        catch { throw new Error(`In “${target}”, use one “tag = meaning” per line. Put prose in General guidance.`); }
      }
      output.push(text);
    }
    return output.join('\n');
  };
}

export async function resolveInstructions(config: Config, vault: InstructionVault): Promise<Config> {
  const snapshot = { ...config };
  if (!hasInstructionSyntax(snapshot.guidance) && !hasInstructionSyntax(snapshot.definitions)) return snapshot;
  const read = instructionReader(vault);
  const guidance = await read(snapshot, 'guidance');
  const definitions = await read(snapshot, 'definitions');
  parseDefinitions(definitions);
  return { ...snapshot, guidance, definitions };
}
