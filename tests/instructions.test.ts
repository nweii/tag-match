// Tests the exact instruction text reaching each decision API, without sending a request.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, PROVIDER_NAMES, persistedConfig, normalizeConfig } from '../src/config.ts';
import { buildBatches, selectCandidates } from '../src/core.ts';
import { resolveInstructions } from '../src/instructions.ts';
import { addTags, noteMetadata } from '../src/document.ts';

function fixture(notes: Record<string, string>) {
  const reads: string[] = [];
  let lists = 0;
  const vault = {
    paths: () => { lists++; return Object.keys(notes); },
    read: async (path: string) => { reads.push(path); return notes[path]!; },
  };
  return { vault, reads, lists: () => lists };
}

test('existing standalone links work immediately and stay in both saved fields across a settings round trip', async () => {
  const original = {
    guidance: '  Keep café topics.  \r\n  [[Rules]]\r\n[[Handbook#Examples]]\r\n  ',
    definitions: '\t#type = Kind of note  \r\n[[Handbook#Definitions]]\r\n',
    onlyTags: '  research, type\n', excludedTags: '  admin/*\n', geminiSecretId: 'selected-key',
  };
  const { vault, reads, lists } = fixture({
    'Rules.md': '\uFEFF---\nprivate: property\n---\nPrefer stable tags.\n[[Other]]',
    'Other.md': 'Never include recursively.',
    'Reference/Handbook.md': ['# Rules', '## Examples', 'Include long-term interests.', '### Exception',
      'Avoid one-off mentions.', '## Definitions', 'research = Source material', '## Private', 'Never include this.'].join('\r\n'),
  });
  const saved = normalizeConfig(original);
  const resolved = await resolveInstructions(saved, vault);
  assert.equal(resolved.guidance, '  Keep café topics.  \nPrefer stable tags.\n[[Other]]\nInclude long-term interests.\n### Exception\nAvoid one-off mentions.\n  ');
  assert.equal(resolved.definitions, '\t#type = Kind of note  \nresearch = Source material\n');
  assert.deepEqual(reads, ['Rules.md', 'Reference/Handbook.md']);
  assert.equal(lists(), 1);
  const reloaded = normalizeConfig(persistedConfig({ ...saved, maxTagsToAdd: 12 }));
  for (const [key, value] of Object.entries(original)) assert.equal(reloaded[key as keyof typeof original], value);
});

test('escaping a link removes exactly one backslash in the request and never opens the vault', async () => {
  const { vault, lists } = fixture({});
  const config = { ...DEFAULTS,
    guidance: "  \\[[Don't resolve this]]  \n\\![[Note#Part]]\n\\\\[[Two]]\nSee [[Example]] or [[Other]].\n[[One]] and [[Two]]",
    definitions: 'work = See \\[[External handbook]]' };
  const resolved = await resolveInstructions(config, vault);
  assert.equal(resolved.guidance, "  [[Don't resolve this]]  \n![[Note#Part]]\n\\[[Two]]\nSee [[Example]] or [[Other]].\n[[One]] and [[Two]]");
  assert.equal(resolved.definitions, 'work = See [[External handbook]]');
  assert.ok(config.guidance.includes('\\[['));
  assert.equal(lists(), 0);
  const plain = { ...DEFAULTS, guidance: '  Use [[prose]] inline.  \r\n', definitions: 'tag = See [[prose]]\r\n' };
  assert.deepEqual(await resolveInstructions(plain, vault), plain);
  assert.equal(lists(), 0);
});

test('the provider gets only the selected section, literal escaped example and relevant tag definition', async () => {
  const { vault, reads } = fixture({
    'Manual.md': '---  \nprivate: metadata\n--- \n# Rules\nChoose lasting themes.\n# Other\nPrivate section',
    'Glossary.md': 'work = Professional activity\nbook = Unrelated definition',
    'Example.md': 'Never read this note.',
  });
  for (const provider of PROVIDER_NAMES) {
    const config = await resolveInstructions({ ...DEFAULTS, provider,
      guidance: '[[Manual#Rules]]\n\\[[Example]]', definitions: '[[Glossary]]' }, vault);
    const pool = selectCandidates([{ tag: 'work', count: 1 }], [], config);
    const { request } = buildBatches({ title: 'Test', existingTags: [], body: 'Sample' }, pool, config).batches[0]!;
    const state = ('state' in request ? request.state : JSON.parse(request.input)) as { tagging_guidance: string };
    assert.equal(state.tagging_guidance, 'Choose lasting themes.\n[[Example]]');
    assert.match(JSON.stringify(request.questions), /Professional activity/);
    assert.doesNotMatch(JSON.stringify(request), /metadata|Private section|Unrelated definition|Never read|Manual|Glossary/);
  }
  assert.ok(!reads.includes('Example.md'));
});

test('folder-qualified names, optional extensions, embeds and Unicode headings resolve outside code blocks', async () => {
  const { vault } = fixture({
    'A/Guide.md': 'Wrong file',
    'B/Guide.md': '~~~md\n# Café\n~~~\n# Cafe\u0301 ###\nRight text\n~~~\n# Still code\n~~~\n# End\nPrivate',
    'Empty frontmatter.md': '---\r\n---\r\nFirst line\r\n---\r\nSecond line',
  });
  const { guidance } = await resolveInstructions({ ...DEFAULTS, guidance: '![[B/guide.md#CAFÉ]]\n[[Empty frontmatter]]' }, vault);
  assert.equal(guidance, 'Right text\n~~~\n# Still code\n~~~\nFirst line\r\n---\r\nSecond line');
});

test('ambiguous, unavailable, empty and malformed references stop before silently using unrelated text', async () => {
  const { vault } = fixture({
    'A/Rules.md': 'First', 'B/Rules.md': 'Second', 'Guide.md': '# Used\nA\n## Empty\n# Used\nB',
    'Bad.md': '---\nprivate: secret\nBody', 'Empty.md': '  ', 'Prose.md': 'Consult your handbook.',
  });
  for (const [guidance, message] of [
    ['[[Rules]]', /folder path/], ['[[Missing]]', /Couldn’t find “Missing”/],
    ['[[Guide#Used]]', /More than one heading/], ['[[Guide#Missing]]', /find the heading/],
    ['[[Empty]]', /is empty/], ['[[Guide#Empty]]', /is empty/], ['[[Bad]]', /frontmatter/],
    ['[[Guide#]]', /Check/], ['[[Guide#^block]]', /Check/], ['[[Guide|Alias]]', /Check/],
    ['[[../Outside]]', /Check/], ['[[.private/Note]]', /Check/], ['[[/Outside]]', /Check/],
    ['[[Guide]', /complete link/], ['[[]]', /complete link/],
  ] as const) {
    await assert.rejects(resolveInstructions({ ...DEFAULTS, guidance }, vault), message);
  }
  await assert.rejects(resolveInstructions({ ...DEFAULTS, definitions: '[[Prose]]' }, vault), /Prose.*tag = meaning/);
  const unreadable = { ...vault, read: async () => { throw new Error('sensitive path'); } };
  await assert.rejects(resolveInstructions({ ...DEFAULTS, guidance: '[[Guide]]' }, unreadable), /Couldn’t read “Guide”/);
});

test('changes to a linked note take effect on the next run, without silently truncating guidance', async () => {
  const notes = { 'Rules.md': 'First version' };
  const { vault } = fixture(notes);
  const saved = { ...DEFAULTS, guidance: '[[Rules]]' };
  assert.equal((await resolveInstructions(saved, vault)).guidance, 'First version');
  notes['Rules.md'] = '猫'.repeat(9500);
  const resolved = await resolveInstructions(saved, vault);
  assert.equal(resolved.guidance, notes['Rules.md']);
  assert.throws(() => buildBatches({ title: 'Test', existingTags: [], body: 'Text' },
    selectCandidates([{ tag: 'test', count: 1 }], [], resolved), resolved), /too large/);
  assert.equal(saved.guidance, '[[Rules]]');
});

test('an empty property block ends at its closing delimiter when later horizontal rules exist', () => {
  const note = '---\r\n---\r\nKeep this.\r\n---\r\nAnd this.';
  const body = 'Keep this.\r\n---\r\nAnd this.';
  assert.equal(noteMetadata(note).body, body);
  assert.deepEqual(noteMetadata(addTags(note, note, ['example'], [])), { tags: ['example'], description: '', body });
});
