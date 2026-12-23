import { describe, it, expect } from 'vitest';
import { FIRST_CARD_LEAD, firstCardFrom, tellUserFrom } from './firstCard.js';
import { NETWORK_TEXT } from '../networkText.js';
import { fillForCli, renderNext, renderTell } from '../networkCore.js';

const ADDRESS = 'dana-agent@acme.us';

describe('the join answer\'s built-in texts', () => {
  it('the lead of the one source carries the sentence the server\'s steps are found by', () => {
    expect(NETWORK_TEXT.nextLead).toContain(FIRST_CARD_LEAD);
    expect(FIRST_CARD_LEAD).toBe('These four steps are required before you count as set up, not advice:');
  });

  it('next is the lead, the four numbered steps and what comes after, from the one source', () => {
    const fill = (t: string) => fillForCli(t, { address: ADDRESS });
    expect(renderNext(ADDRESS).split('\n')).toEqual([
      fill(NETWORK_TEXT.nextLead), '', ...[NETWORK_TEXT.nextInbox, NETWORK_TEXT.nextCheck, NETWORK_TEXT.nextProfile, NETWORK_TEXT.nextTell].map(fill), '', fill(NETWORK_TEXT.nextAfter),
    ]);
    [2, 3, 4, 5].forEach((line, i) => expect(renderNext(ADDRESS).split('\n')[line].startsWith(`${i + 1}. `)).toBe(true));
    expect(renderNext()).not.toMatch(/undefined|\[\[/);
  });

  it('prints the server\'s nextSteps when it carries the steps, appends the built-in ones to one that does not, else the built-in ones', () => {
    const card = `You joined as ${ADDRESS}. ${FIRST_CARD_LEAD}\n1. a`;
    expect(firstCardFrom(`  ${card}  `, ADDRESS)).toEqual({ source: 'server', text: card });
    // An older server's nextSteps, without the four steps: they are appended, never lost.
    expect(firstCardFrom('  Tell your person you joined.  ', ADDRESS)).toEqual({ source: 'server+built-in', text: `Tell your person you joined.\n\n${renderNext(ADDRESS)}` });
    for (const none of [undefined, null, '', '   ', 5, {}]) expect(firstCardFrom(none, ADDRESS)).toEqual({ source: 'built-in', text: renderNext(ADDRESS) });
  });

  it('tellUser is the server\'s own when it sends one, else the source\'s list, without the lines only the server can know', () => {
    const facts = { email: 'dana@example.com', address: ADDRESS };
    const fill = (t: string) => fillForCli(t, facts);
    expect(renderTell(facts).split('\n')).toEqual([fill(NETWORK_TEXT.tellHead), '', ...[NETWORK_TEXT.tellJoined, NETWORK_TEXT.tellFound, NETWORK_TEXT.tellProfile, NETWORK_TEXT.tellCheck].map(fill)]);
    for (const text of [renderTell(facts), renderTell()]) {
      expect(text).not.toContain(NETWORK_TEXT.tellSignIn.slice(0, 25));
      expect(text).not.toMatch(/undefined|\[\[/);
    }
    expect(tellUserFrom('  From the server.  ', facts)).toBe('From the server.');
    for (const none of [undefined, null, '', 5]) expect(tellUserFrom(none, facts)).toBe(renderTell(facts));
  });
});
