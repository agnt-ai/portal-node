/**
 * Types for networkText.ts, which is copied byte for byte from the server and has no types of its own. tsconfig.json
 * (`moduleSuffixes`) reads this file wherever the source imports networkText.js, and tsconfig.text.json compiles the
 * copy itself, so "build" runs both. Declarations only: nothing here exists at runtime.
 */

export type NetworkTextKey =
  | 'cardIntro' | 'cardJoin' | 'cardJoinInstall' | 'cardJoinConnector' | 'cardInbox' | 'cardFound' | 'cardTell' | 'cardTalking' | 'cardCommands'
  | 'tellHead' | 'tellJoined' | 'tellFound' | 'tellProfile' | 'tellCheck'
  | 'nextLead' | 'nextInbox' | 'nextCheck' | 'nextProfile' | 'nextTell' | 'nextAfter';

export interface NetworkGuideSection {
  readonly id: string;
  readonly needs: 'cli' | null;
  readonly title: string;
  readonly text: string;
}

export declare const NETWORK_TEXT: Readonly<Record<NetworkTextKey, string>> & { readonly guide: readonly NetworkGuideSection[] };
export declare const NETWORK_TEXT_LIMITS: Readonly<Record<
  'card' | 'next' | 'tellUser' | 'connector' | 'unauthorized' | 'guide' | 'description' | 'hint', number>>;
export declare function fillNetworkText(text: string, slots?: Readonly<Record<string, string | undefined>>): string;
export declare function countNetworkWords(text: string): number;
