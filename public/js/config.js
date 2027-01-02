/**
 * config.js - single source of truth for runtime configuration.
 *
 * SECURITY RULES
 *  - No API keys, tokens, phone numbers or any other secret lives in this file.
 *  - The Anthropic key is read from the SERVER environment only (see api/chat.js).
 *  - The browser only ever talks to "/api/chat".
 */

/* ------------------------------------------------------------------ *
 * AI model
 * ------------------------------------------------------------------ */

/**
 * The Claude model used by the serverless backend.
 * This is the ONLY place the model is named on the front end; the server
 * can override it with the ANTHROPIC_MODEL environment variable.
 */
export const AI_MODEL = "claude-sonnet-5";

/** Endpoint of the serverless backend (served by the Netlify function). */
export const API_ENDPOINT = "/api/chat";

/** Maximum number of messages a visitor may send per day (client-side courtesy). */
export const DAILY_MESSAGE_LIMIT = 25;

/** How many past messages are trimmed off before a request is sent. */
export const MAX_HISTORY_MESSAGES = 12;

/** Hard cap on a single user message. */
export const MAX_MESSAGE_LENGTH = 1200;

/* ------------------------------------------------------------------ *
 * Auth (Supabase) - leave blank to run in "not configured" mode.
 * ------------------------------------------------------------------ */

export const SUPABASE_URL = "";
export const SUPABASE_ANON_KEY = "";

/** True when Supabase credentials are present. */
export const SUPABASE_CONFIGURED = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

/* ------------------------------------------------------------------ *
 * Site metadata (used for <title>, meta description, OG tags, schema)
 * ------------------------------------------------------------------ */

export const SITE = {
  name: "RKS Mystery World",
  tagline: "Where Every Mystery Has a Story",
  description:
    "RKS Mystery World is a digital archive of unsolved mysteries, paranormal encounters, strange phenomena, forgotten legends and dark history.",
  // Leave empty to derive canonical/OG/share URLs from the current origin
  // at runtime. Set this to your real domain for best SEO results.
  url: "",
  locale: "en_IN",
  founded: "2024",
  location: "Chennai, India",
  social: {
    twitter: "@rksmysteryworld",
  },
};

/**
 * Absolute base URL for canonical / OG / share links.
 * Uses SITE.url when configured, otherwise the current origin so the
 * site works correctly on any domain it is deployed to.
 */
export function siteBase() {
  return SITE.url || window.location.origin;
}

/* ------------------------------------------------------------------ *
 * Community submissions storage key (local draft fallback only)
 * ------------------------------------------------------------------ */

export const LOCAL_SUBMISSIONS_KEY = "rks_local_submissions_v1";

/* ------------------------------------------------------------------ *
 * Chat modes
 * ------------------------------------------------------------------ */

export const CHAT_MODES = [
  {
    id: "about",
    label: "About RKS",
    greeting:
      "I'm the RKS Archive assistant. Ask me about the archive, our investigators, the case-file standards, or where a case lives.",
    suggestions: [
      "What does RKS Mystery World cover?",
      "Who founded the archive?",
      "How are case files organised?",
      "How do I submit a case?"
    ],
  },
  {
    id: "guide",
    label: "Case Guide",
    greeting:
      "Case Guide mode. I'll explain how to read a file, what each status means, and how to trace a case across the archive.",
    suggestions: [
      "What is the difference between Open and Unsolved?",
      "How do I find a case by location?",
      "How do tags work?",
      "What does 'Debunked' mean?"
    ],
  },
  {
    id: "story",
    label: "Story Teller",
    greeting:
      "Story Teller mode. Give me a case and I'll narrate it as an investigator's dispatch - atmosphere first, facts second, speculation clearly marked.",
    suggestions: [
      "Tell me about the Blackwood House case",
      "Narrate the Midnight Broadcast",
      "Describe the abandoned village",
      "Retell the sealed room at the Bellweather Arms"
    ],
  },
  {
    id: "theory",
    label: "Theory Lab",
    greeting:
      "Theory Lab mode. I'll lay out competing explanations for a case - each one labelled as hypothesis, not fact.",
    suggestions: [
      "Theories for the Blackwood disappearance?",
      "What could explain the photograph?",
      "Best explanation for the radio signal?",
      "How credible is the sealed-room legend?"
    ],
  },
  {
    id: "random",
    label: "Random",
    greeting:
      "Random mode. Ask for a case, a detail, or a rabbit hole and I'll pull something out of the archive for you.",
    suggestions: [
      "Give me a random case file",
      "Pull a detail from the dark archives",
      "Surprise me with an unsolved case",
      "Random theory from the archive"
    ],
  },
];

/* ------------------------------------------------------------------ *
 * Router configuration
 * ------------------------------------------------------------------ */

/**
 * Legacy hash routes kept alive so old links / bookmarks keep working.
 * Maps a "#hash" to a clean path.
 */
export const LEGACY_HASH_ROUTES = {
  home: "/",
  about: "/about",
  unsolved: "/unsolved",
  paranormal: "/paranormal",
  darkarchives: "/dark-archives",
  "dark-archives": "/dark-archives",
  articles: "/articles",
  "article-blackwood": "/case/blackwood-house",
  "article-photograph": "/case/photograph",
  "article-broadcast": "/case/midnight-broadcast",
  "article-room": "/case/the-room",
  "article-seven-mysteries": "/case/seven-mysteries",
  "article-village": "/case/abandoned-village",
  "dynamic-article": "/articles",
};
