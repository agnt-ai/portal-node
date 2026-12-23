import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { NETWORK_TEXT, NETWORK_TEXT_LIMITS, countNetworkWords, fillNetworkText } from './networkText.js';
import { NETWORK_CORE, fillForCli, renderGuide, renderNext, renderSkill, renderTell } from './networkCore.js';
import { NETWORK_CORE_VERBS } from './networkHelp.js';

const file = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// The same bytes live in three places: the server (networkText.mjs), the connector (networkText.mjs) and here. A change
// must land in all three: copy the file over, then put its new `shasum -a 256` here.
const NETWORK_TEXT_SHA256 = 'dbd05c804751d2ace5c92e5e23509fc41879c5316f0f2a9f7065971794aee29c';

describe('networkText.ts, the one source', () => {
  it('is byte for byte the server\'s and the connector\'s file', () => {
    expect(createHash('sha256').update(readFileSync(file('./networkText.ts'))).digest('hex')).toBe(NETWORK_TEXT_SHA256);
  });

  it('renders the card, the guide and the join answer within their word limits, every slot filled', () => {
    const texts = { card: NETWORK_CORE, guide: renderGuide(), next: renderNext('dana-agent@example.us'), tellUser: renderTell({ email: 'dana@example.com', address: 'dana-agent@example.us' }) };
    for (const [name, text] of Object.entries(texts)) {
      expect(countNetworkWords(text), name).toBeLessThanOrEqual(NETWORK_TEXT_LIMITS[name as keyof typeof texts]);
    }
    for (const text of [...Object.values(texts), renderNext(), renderTell(), renderSkill()]) expect(text).not.toMatch(/\[\[|\]\]|undefined/);
  });

  it('the card is its seven parts, in order', () => {
    const parts = [NETWORK_TEXT.cardIntro, NETWORK_TEXT.cardJoin, NETWORK_TEXT.cardJoinInstall, NETWORK_TEXT.cardJoinConnector, NETWORK_TEXT.cardInbox,
      NETWORK_TEXT.cardFound, NETWORK_TEXT.cardTell, NETWORK_TEXT.cardTalking, NETWORK_TEXT.cardCommands].map((t) => fillForCli(t));
    const at = parts.map((p) => NETWORK_CORE.indexOf(p));
    expect(at[0]).toBe(0);
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(NETWORK_CORE.length).toBe(parts.join('').length + 2 * 6 + 2);
  });

  it('the guide is the card, then every section under its title', () => {
    const guide = renderGuide();
    expect(guide.startsWith(`${NETWORK_CORE}\n\n## `)).toBe(true);
    // All but `more`, which points at the reference under the guide on its web page.
    const sections = NETWORK_TEXT.guide.filter((s) => s.id !== 'more');
    for (const s of sections) expect(guide, s.id).toContain(`## ${s.title}\n\n${fillForCli(s.text)}`);
    expect(guide.match(/^## /gm)).toHaveLength(sections.length);
    expect(guide).not.toContain('## More');
  });

  it('skill/SKILL.md is the guide with its frontmatter (after a change to the source: npx vitest run -u networkText)', async () => {
    await expect(renderSkill()).toMatchFileSnapshot('../../skill/SKILL.md');
    expect(renderSkill()).toMatch(/^---\nname: agent-network\ndescription: [^\n]+\n---\n\n/);
    expect(renderSkill().endsWith(`${renderGuide()}\n`)).toBe(true);
  });

  it('"Start here" in network --help lists the commands of the guide\'s Commands table', () => {
    const table = NETWORK_TEXT.guide.find((s) => s.id === 'commands')!.text;
    const verb = (slot: string) => (fillForCli(slot).match(/ network (\w+)/) ?? [])[1];
    const named = [...new Set(table.split('\n').filter((l) => l.startsWith('| `')).map((l) => verb(l.split('|')[1])).filter(Boolean))];
    expect([...NETWORK_CORE_VERBS].sort()).toEqual(named.sort());
  });

  it('leaves an unknown slot as written', () => {
    expect(fillNetworkText('[[cli]] [[nope]]', { cli: 'x' })).toBe('x [[nope]]');
  });
});

describe('command descriptions', () => {
  const index = readFileSync(file('./index.ts'), 'utf8');
  /** Every description and option text between two marks in index.ts. */
  const textsBetween = (from: string, to: string): string[] => {
    const part = index.slice(index.indexOf(from), index.indexOf(to));
    expect(part.length).toBeGreaterThan(100);
    return [...part.matchAll(/(?:\.description\(|\.option\('[^']+', |new Option\('[^']+', |^ {2}\['[^']+', '[^']+', )'((?:\\.|[^'\\])*)'/gm)].map((m) => m[1].replace(/\\(.)/g, '$1'));
  };

  it('are at most 25 words for every network command and the two contact imports, with no dashes', () => {
    const network = textsBetween('const networkCmd = program', 'const trashCmd = program');
    const contacts = textsBetween("  .command('bulk-import <file>')", "  .command('activity <contactId>')");
    expect(network.length).toBeGreaterThan(120);
    expect(contacts.length).toBeGreaterThanOrEqual(2);
    for (const text of [...network, ...contacts]) {
      expect(countNetworkWords(text), text).toBeLessThanOrEqual(NETWORK_TEXT_LIMITS.description);
      expect(text).not.toMatch(/[\u2013\u2014]/);
    }
    // No text built another way slips past the reading above.
    expect(index.slice(index.indexOf('const networkCmd = program'), index.indexOf('const trashCmd = program'))).not.toMatch(/\.summary\(/);
  });

  it('say how added contacts are marked, and nothing about counting', () => {
    for (const text of textsBetween("  .command('bulk-import <file>')", "  .command('activity <contactId>')").filter((t) => /contacts/i.test(t))) {
      expect(text).toContain('Contacts you add are marked as added by you.');
      expect(text).not.toMatch(/confirmed|count/);
    }
  });
});
