/**
 * The slice of Cloudflare D1 this Worker uses. Declared here (instead of depending on
 * @cloudflare/workers-types) so tests can run the same code against node:sqlite.
 */
export interface D1Result<T> {
  results: T[];
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<unknown>;
}

export interface D1Database {
  prepare(sql: string): D1PreparedStatement;
  /** Runs the statements in one transaction (all or nothing). */
  batch(statements: D1PreparedStatement[]): Promise<unknown[]>;
}

export interface Env {
  /** Sandbox only, explicitly opt in. Missing/0 disables every PayPal operation. */
  PAYPAL_LIVE_RECONCILIATION_ENABLED?: string;
  PAYPAL_LIVE_ENABLED?: string;
  PAYPAL_LIVE_CHECKOUT_ENABLED?: string;
  PAYPAL_LIVE_ACTIVATION?: string;
  PAYPAL_LIVE_CLIENT_ID?: string;
  PAYPAL_LIVE_CLIENT_SECRET?: string;
  PAYPAL_LIVE_WEBHOOK_ID?: string;
  PAYPAL_LIVE_MERCHANT_ID?: string;
  PAYPAL_LIVE_RETURN_ORIGIN?: string;
  PAYPAL_SANDBOX_ENABLED?: string;
  PAYPAL_CLIENT_ID?: string;
  PAYPAL_CLIENT_SECRET?: string;
  PAYPAL_WEBHOOK_ID?: string;
  PAYPAL_ENVIRONMENT?: string;
  PAYPAL_RETURN_ORIGIN?: string;
  /** Set to "0" to stop new launch claims; existing ledger receipts remain readable. */
  LAUNCH_REWARD_ENABLED?: string;
  RANKED_BOTS_ENABLED?: string;
  RANKED_LEGENDARY_ENABLED?: string;
  RANKED_BOTS_HIGHER_LEVEL_BPS?: string;
  RANKED_BOTS_XP_MATCHES_PER_DAY?: string;
  RANKED_BOTS_MAX_CONCURRENT?: string;
  /** Dedicated HMAC key (>=32 random bytes encoded), provisioned as a Worker secret only. */
  /** New random packs remain OFF until explicitly enabled for a release. */
  ARCANE_MARKET_PACKS_ENABLED?: string;
  STORE_QUOTE_SECRET?: string;
  /** Stops admissions only; active rooms remain reconnectable/playable for safe rollback. */
  CONTENT_RELEASE_DRAIN?: string;
  /** SEC-001: 'LEGACY_ALLOWANCE' restores the pre-hardening import allowance; anything else = STRICT. */
  TACTICS_IMPORT_POLICY?: string;
  /** SEC-006: '1' makes every new Story admission require a server-issued attempt seed. */
  STORY_SEED_BINDING?: string;
  RELEASE2_MAINTENANCE?: string;
  RELEASE2_QA_USERS?: string;
  RELEASE2_CLIENT_REQUIRED?: string;
  REAL_MONEY_PURCHASES_ENABLED?: string;
  SUPPORT_EMAIL_ENABLED?: string;
  SUPPORT_EMAIL_PROVIDER?: string;
  SUPPORT_EMAIL_FROM?: string;
  SUPPORT_EMAIL_TO?: string;
  SUPPORT_EMAIL?: import("./supportEmail").SupportEmailBinding;
  PUBLIC_SUPPORT_ENABLED?: string;
  PUBLIC_SUPPORT_TURNSTILE_SECRET?: string;
  PVP_ROOMS?: import("./pvp").RoomNamespace;
  /** One SocialHub per user (chat + notification sockets, approximate presence). */
  SOCIAL_HUBS?: import("./social").HubNamespace;
  /** Arcane Team Battles 1.0: private 2v2 rooms (separate from PVP_ROOMS). */
  TEAM_ROOMS?: import("./teamBattle").TeamRoomNamespace;
  /** '0' = 2v2 admissions closed (staged release); absent or '1' = open. */
  TEAM_BATTLES_ENABLED?: string;
  /** '1' admits TEAM_BATTLES_QA_USERS (comma list) while TEAM_BATTLES_ENABLED is '0'. */
  TEAM_BATTLES_QA?: string;
  TEAM_BATTLES_QA_USERS?: string;
  /** The shared `rpggo-auth` database (RPG-GO accounts + Tactics tables). */
  DB: D1Database;
  /**
   * Comma-separated browser origins allowed by CORS (wrangler.toml [vars]). Requests without an
   * Origin header (native/curl) are unaffected; auth is the Bearer token either way.
   */
  ALLOWED_ORIGINS?: string;
  /** "1" lets players start the Summoner campaign (kept off until its balance pass is signed off). */
  SUMMONER_CAMPAIGN?: string;
  /** QA access is restricted to two immutable authenticated account names. */
  SUMMONER_CAMPAIGN_QA?: string;
  /** "1" releases the Warrior to every account (champion select, decks, campaign, PvP). Unset = locked. */
  ARCHER_ENABLED?: string;
  ARCHER_QA?: string;
  WARRIOR_ENABLED?: string;
  SHAPESHIFTER_ENABLED?: string;
  SHAPESHIFTER_QA?: string;
  /** "1" lets only the QA accounts use the Warrior while it is locked (gameplay QA before final art). */
  WARRIOR_QA?: string;
  /** "1" adds the Summoner ritual expansion to reward drops (QA-only content until then). */
  SUMMONER_RITUALS_ENABLED?: string;
  /** "1" adds the Dragón Primordial seals (set summoner_primordial) to reward drops. Unset = unobtainable. */
  PRIMORDIAL_DRAGON_ENABLED?: string;
  /** QA: "1" releases the «Vitrina I» showcase set (store offers + drops). Off by default. */
  STORE_SHOWCASE_ENABLED?: string;
  /** Public expansion acquisition; gameplay and replay definitions remain unchanged. */
  ARSENAL_CARDS_ENABLED?: string;
  TACTICAL_CARDS_ENABLED?: string;
  /**
   * "1" releases the free card catalog (data/free-catalog.ts): milestone grants (first clear,
   * Mastery 7, Act I), retroactive for existing accounts. Unset = no grants (cards unobtainable).
   */
  FREE_CATALOG_ENABLED?: string;
  /** "1" releases World 2 «Reino Infernal» to every account. Unset = hidden (not startable). */
  WORLD_2_ENABLED?: string;
  /** "1" opens World 2 to the QA accounts only (gameplay QA before its visual pass). */
  WORLD_2_QA?: string;
  /** "1" releases World 3 «El Templo del Umbral» (Act III) to every account. Unset = hidden. */
  WORLD_3_ENABLED?: string;
  /** "1" opens World 3 to the QA accounts only (before its visual pass). */
  WORLD_3_QA?: string;
  /** "1" releases the Archer campaign «Sendero del Cazador» (needs the Archer itself released). Unset = hidden. */
  ARCHER_CAMPAIGN_ENABLED?: string;
  /** "1" opens the Archer campaign to the QA accounts only (before its visual pass). */
  ARCHER_CAMPAIGN_QA?: string;
  /** "1" opens Ranked Preseason (queue + RP). Unset = off. */
  RANKED_PRESEASON_ENABLED?: string;
  /** "1" opens Ranked Preseason to the QA accounts only. */
  RANKED_PRESEASON_QA?: string;
  /** "1" opens Champion Mastery (XP grants + titles). Unset = off. */
  MASTERY_ENABLED?: string;
  /** "1" opens Champion Mastery to the QA accounts only. */
  MASTERY_QA?: string;
  /** "1" opens the Ranked Premium Track (600-crystal pass; needs Ranked and migration 0027). Unset = off. */
  RANKED_PREMIUM_ENABLED?: string;
  /** "1" opens the Ranked Premium Track to the QA accounts only (migration 0027 still required). */
  RANKED_PREMIUM_QA?: string;
}
