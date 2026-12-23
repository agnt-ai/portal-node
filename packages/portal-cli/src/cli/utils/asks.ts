/** The words an agent says to its person when signing them up, in one place, so every command's "askUser" says the same. */

/** The email question, for every sign-up: each one gives the person a free account. */
export const ASK_EMAIL = "What's your email address? I'll use it to sign you up for a free {{accountName}} account.";

export function askForCode(email: string): string {
  return `I've emailed a code to ${email} to confirm it's you. What is it?`;
}
