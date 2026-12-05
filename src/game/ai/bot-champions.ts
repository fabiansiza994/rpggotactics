/** Ordinary AI opponents only. Bosses retain their separate server-authorized allocation. */
export const STANDARD_BOT_CHAMPIONS = ['mage','summoner','shapeshifter','archer','warrior'] as const;
export type StandardBotChampion = typeof STANDARD_BOT_CHAMPIONS[number];
export const isStandardBotChampion = (id: unknown): id is StandardBotChampion =>
  typeof id === 'string' && (STANDARD_BOT_CHAMPIONS as readonly string[]).includes(id);
