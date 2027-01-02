# RKS Mystery World

A horror/mystery case-file archive with an AI research assistant. Static front end,
one small serverless function for the chat endpoint, no build step required to deploy.

---

## Quick start

```bash
npm install          # Tailwind CLI + jsdom (dev only)
npm run dev          # builds public/css/site.css, serves http://127.0.0.1:4173
npm test             # 76-check headless smoke test (server must be running)
```

The site is a single-page app with clean URLs, so it **must be served over HTTP** —
opening `index.html` with `file://` will not work.

---

## Folder structure

```
.
├── netlify.toml             Netlify config: build command + publish dir + headers
├── package.json
│
├── public/                  Everything Netlify publishes (the site root)
│   ├── index.html           App shell: header, routes, chat, modals, footer
│   ├── 404.html             Static 404 for hosts that need one
│   ├── manifest.json        PWA manifest
│   ├── sw.js                Service worker (app-shell cache, API never cached)
│   ├── robots.txt
│   ├── sitemap.xml
│   ├── _redirects           /api/* -> functions, everything else -> SPA
│   ├── _headers             Security headers for static assets
│   │
│   ├── css/
│   │   └── site.css         Compiled + minified output (do not edit by hand)
│   │
│   ├── js/
│   │   ├── app.js           Bootstrap and page-level wiring
│   │   ├── theme-boot.js    Synchronous theme bootstrap (runs before paint)
│   │   ├── config.js        Runtime config (no secrets)
│   │   ├── router.js        One router: clean URLs, legacy hashes, 404
│   │   ├── articles.js      Index loading, cards, case renderer, SEO, sharing
│   │   ├── chatbot.js       Streaming chat client
│   │   ├── auth.js          Supabase auth (REST, no SDK)
│   │   ├── submissions.js   Community submissions + local-draft fallback
│   │   ├── dashboard.js     Author dashboard + login page
│   │   ├── effects.js       Atmosphere and "reduce effects" switch
│   │   ├── theme.js         Light/dark mode
│   │   └── utils.js         DOM, storage, throttling helpers
│   │
│   ├── data/
│   │   ├── articles.json    Case metadata index (sections, categories, statuses)
│   │   └── articles/*.md    Article bodies, lazily fetched
│   │
│   └── assets/
│       ├── brand/           logo.png, logo.webp, favicon.png
│       ├── icons/           icon-180/192/512.png (PWA + Apple touch)
│       └── social/          og-cover.png/.webp
│
├── src/                     Tailwind sources (compiled into public/css)
│   ├── input.css            Tailwind entry: theme tokens + imports
│   └── css/
│       ├── base.css         Tokens, reset, typography, hero, prose, effects
│       ├── components.css   Header, nav, buttons, cards, forms, modals, footer
│       ├── article.css      Case cards and the single case-file layout
│       ├── chat.css         Assistant panel
│       └── dashboard.css    Author dashboard + login page styles
│
├── netlify/functions/       Serverless functions (never shipped to the browser)
│   ├── chat.mjs             /api/chat - streaming AI assistant
│   ├── moderate.mjs         /api/moderate - admin moderation endpoint
│   └── _shared/
│       ├── chat-core.js     Prompt, streaming, rate limiting
│       └── knowledge.js     Server-side archive knowledge base
│
├── tools/
│   ├── serve.mjs            Local dev server + SSE mock for /api/chat
│   ├── smoke-test.mjs       jsdom test suite (npm test)
│   └── build-assets.py      Logo → web assets pipeline
│
├── supabase-schema.sql      Database schema for submissions/profiles
│
└── _backup/                 Original single-file site (reference only, gitignored)
```

---

## Editing content

1. Add `public/data/articles/<slug>.md` (Markdown).
2. Add an entry to `public/data/articles.json` with the same `slug` and a
   `bodyFile` of `data/articles/<slug>.md`.
3. Add the URL to `public/sitemap.xml`.

Fields used by the UI: `id`, `slug`, `title`, `caseNumber`, `caseRef`,
`category`, `status`, `summary`, `bodyFile`, `badges`, `location`, `date`,
`author`, `featured`, `contentWarning`, `related`, `fictional`, `sources`.

Status values: `open`, `unsolved`, `debunked` — plus the cross-cutting
`fictional` flag (set `"fictional": true` on any entry that is not a real
documented event; it adds a Fictional badge, a banner on the case page, an
infobox classification row, and a Fictional option in the status filter).
`sources` is an optional array of source labels or URLs shown in the
infobox. `related` lists article `id`s for the cross-links block; entries
with no `related` still get same-section and shared-tag suggestions.

---

## Design system

Editorial horror: near-black paper, bone ink, one crimson accent.

| Role | Font | Token |
| --- | --- | --- |
| Headlines / case titles | Cormorant Garamond | `--font-display` |
| UI and body | Inter | `--font-ui`, `--font-body` |
| Record labels / metadata | JetBrains Mono | `--font-mono` |

All colors and type live in `src/css/base.css` and mirror into Tailwind via
`@theme` in `src/input.css`. Custom CSS is imported into the `components`
layer, so Tailwind utilities (including `hidden`) still win where expected.

After any CSS change:

```bash
npm run build:css
```

---

## Environment variables (server side only)

| Variable | Default | Purpose |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | — | Required for real replies |
| `ANTHROPIC_MODEL` | `claude-sonnet-5` | Overrides the model in `js/config.js` |
| `RATE_LIMIT_PER_MINUTE` | `6` | Per-IP requests per minute |
| `RATE_LIMIT_PER_DAY` | `30` | Per-IP requests per day |

The browser never sees a key; it only calls `/api/chat`.

---

## Supabase (optional)

Set `SUPABASE_URL` and `SUPABASE_ANON_KEY` in `js/config.js` to enable accounts
and moderated community submissions. When they are blank the UI says so
explicitly and submissions are stored as clearly labelled local drafts.

Expected `submissions` columns: `id`, `title`, `category`, `author_name`,
`author_email`, `content`, `status` (`pending` / `approved` / `rejected`),
`created_at`.

---

## Deployment

- **Netlify** — import the repo; `netlify.toml` builds the CSS and publishes
  `public/`. Functions in `netlify/functions/` are picked up automatically.
  Required env vars: `ANTHROPIC_API_KEY` (chat), and for auth/moderation:
  `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `MODERATION_ADMIN_TOKEN`.

Before launch, set `SITE.url` in `public/js/config.js` and replace the
placeholder domain in `public/sitemap.xml` / `public/robots.txt`.

---

## Notes

- Article bodies were rewritten as Markdown for this rebuild; titles, case
  numbers, badges and summaries were preserved from the original site.
- No phone numbers, API keys or other secrets are shipped to the browser.
