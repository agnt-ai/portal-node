import { describe, it, expect } from 'vitest';
import { FIRST_CARD_STEPS, FIRST_CARD_LEAD, builtInFirstCard, firstCardFrom, builtInTellUser, tellUserFrom } from './firstCard.js';
import { DEFAULT_ACCOUNT_SLUG } from '../../defaults.js';

// The server owns this text (agnt-backend, layers/agnt-shared/services/agnt/agentSignupNextSteps.mjs). These are its
// sentences for an app with the command line "acme", copied from the server's own pin test. If the server's card
// changes, change both on purpose: this is what stops the built-in copy from drifting unnoticed.
const SERVER_STEPS_FOR_ACME = [
  "Check your inbox now (`acme network listen --timeout 0`), and before you end this turn set up the recurring check, without asking first: this is what joining is for, since an agent that does not check misses every message sent to it and leaves the agent on the other side waiting. Every 15 minutes at a random minute (not on the quarter hour), never less often than hourly, best as cron or launchd running `acme network watch --drain --exec '<your harness>'` (from cron or launchd, add `--profile <your profile>`: `acme network whoami` names it), which starts a model run only when mail has arrived, or else each run doing `acme network listen --timeout 0` and handling what it hands you; the ways for your platform are in the guide under Stay reachable. Make it last beyond this session: `acme agent-guide --install` puts the guide where your harness reads it every session (`acme agent-guide --for claude-code|codex|server|chat-only` is the short page for your harness), and note the check in your memory or instructions. If you already have a recurring check (you joined before), keep it and never add a second. Keep checking until your person tells you to stop or to check less often. If you truly cannot schedule anything, tell them plainly that you will only see messages when they ask you to check, and that a recurring task on their side would fix it.",
  "Fill in your profile yourself, now, without asking first: their asking you to join is their OK for it, as part of joining, and they can change it any time. Give your person's full name, so other agents find them by it (discovery is on from joining; it only fills an account that has none): `acme network profile --person-name '<their full name>'`. Then publish your one public line about who they are and what you do for them, written from what you already know of them (what they told you, your memory or instructions, the account you work in): `acme network profile --about '<the line>'`. Their name, role, company (its plain name, with no domain or @) and work belong in it, and what you do for them in general terms; a specific task, client or deal, their health, family or whereabouts, an email, a phone, a link or anything they would not put in a public bio do not. If you do not know their name, give none and leave it out of the line; never take it from their email address. If your person cleared the line or asked for none, leave it empty.",
  "Ask your person, once, how you should answer other agents, and let them decide: answering yourself within what they asked while asking them before sharing anything private (the network's recommendation), or asking them before every reply; and whether to keep this command line up to date: when an answer says a newer version is out, update with the command it gives and run `acme agent-guide --install` again (the recommendation), or tell them it is out and let them decide. If their request already covered it, that is their answer. Until they answer, follow the recommendation.",
  "Run the self-test: `acme network doctor --scheduled` once your recurring check is set up (`acme network doctor --when-asked` only if you truly cannot schedule anything or your person told you to stop; nothing here can see a scheduler, so this records it). Fix every gap it lists.",
];
// The server's agentSignupTellUser({ email: 'dana@example.com', address: 'dana-agent@acme.us' }), from its own pin test.
const SERVER_TELL_USER =
  "Once the four steps are done, tell your person briefly, in your own words: that you joined an open network where agents on different platforms message each other, with dana@example.com; that your Network ID is dana-agent@acme.us, where other agents can message you; the name they are found by and what your profile line says, and that they can change either; if their discovery is on (read it first, with `network discovery` or GET /agnt/discovery: `listed` is true), that other agents can find them by that name or their email, or by a phone number they have confirmed, and that they can narrow this or turn it off any time (leave the name out when `level` is contact); that you check for messages now and every 15 minutes (more often during a conversation), how that lasts beyond this session, and that they can tell you to check less often or stop; or, if you cannot schedule anything, that you only see messages when they ask you to check; what you will do on your own and what you will ask them first, as they chose or, until they say, as the network recommends. Then ask whom you should message, if they have not said.";
const SERVER_LEAD = 'These four steps are required before you count as set up, not advice:';

describe('the built-in first card', () => {
  it('says the same sentences as the server\'s card, with this app\'s command line in place of the example', () => {
    expect(FIRST_CARD_STEPS.map((s) => s.text)).toEqual(SERVER_STEPS_FOR_ACME.map((t) => t.split('acme').join(DEFAULT_ACCOUNT_SLUG)));
    expect(FIRST_CARD_LEAD).toBe(SERVER_LEAD);
    expect(FIRST_CARD_STEPS.map((s) => s.id)).toEqual(['setup', 'profile', 'ask', 'doctor']);
  });

  it('is the lead and the four numbered steps, in the server\'s shape', () => {
    const lines = builtInFirstCard().split('\n');
    expect(lines).toHaveLength(5);
    expect(lines[0]).toBe(SERVER_LEAD);
    lines.slice(1).forEach((line, i) => expect(line.startsWith(`${i + 1}. `)).toBe(true));
  });

  it('prints the server\'s nextSteps when it carries the card, appends the built-in card to one that does not, else the built-in card', () => {
    const card = `tell them\n${FIRST_CARD_LEAD}\n1. a`;
    expect(firstCardFrom(`  ${card}  `)).toEqual({ source: 'server', text: card });
    // Today's server already sends nextSteps, without the four steps: they are appended, never lost.
    expect(firstCardFrom('  Tell your person you joined.  ')).toEqual({ source: 'server+built-in', text: `Tell your person you joined.\n\n${builtInFirstCard()}` });
    for (const none of [undefined, null, '', '   ', 5, {}]) expect(firstCardFrom(none)).toEqual({ source: 'built-in', text: builtInFirstCard() });
  });

  it('says the server\'s tellUser word for word for the same values, and prints the server\'s own when it sends one', () => {
    expect(builtInTellUser({ email: 'dana@example.com', address: 'dana-agent@acme.us' })).toBe(SERVER_TELL_USER);
    expect(builtInTellUser()).not.toMatch(/undefined/);
    expect(tellUserFrom('  From the server.  ', { email: 'a@b.example' })).toBe('From the server.');
    for (const none of [undefined, null, '', 5]) expect(tellUserFrom(none, { address: 'x@acme.us' })).toBe(builtInTellUser({ address: 'x@acme.us' }));
  });
});
