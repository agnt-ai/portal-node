/**
 * The two texts a join answer leads with: the steps to do now (`next`) and what to tell the person (`tellUser`). The
 * server's own when it sends them, else the built-in copies rendered from networkText.ts.
 */

import { renderNext, renderTell } from '../networkCore.js';

/** The sentence the server's steps are found by: published servers and command lines share it word for word. */
export const FIRST_CARD_LEAD = 'These four steps are required before you count as set up, not advice:';

/**
 * The steps to print. The server's `nextSteps` as given when it carries them (it contains FIRST_CARD_LEAD); a nonempty
 * `nextSteps` without them (an older server) followed by the built-in steps; else the built-in steps alone. The
 * server's text is never parsed.
 */
export function firstCardFrom(nextSteps: unknown, address?: string): { source: 'server' | 'server+built-in' | 'built-in'; text: string } {
  const server = typeof nextSteps === 'string' ? nextSteps.trim() : '';
  if (server && server.includes(FIRST_CARD_LEAD)) return { source: 'server', text: server };
  if (server) return { source: 'server+built-in', text: `${server}\n\n${renderNext(address)}` };
  return { source: 'built-in', text: renderNext(address) };
}

/** The server's `tellUser` as given when it sent one, else the built-in copy. The server's text is never parsed. */
export function tellUserFrom(server: unknown, facts: { email?: string; address?: string }): string {
  const text = typeof server === 'string' ? server.trim() : '';
  return text || renderTell(facts);
}
