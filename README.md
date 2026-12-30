# RKS Mystery World

A horror/mystery case-file archive with an AI research assistant. Static front end,
one small serverless function for the chat endpoint, no build step required to deploy.

---

## Quick start

```bash
npm install          # Tailwind CLI + jsdom (dev only)
npm run dev          # builds css/site.css, serves http://127.0.0.1:4173
npm test             # 76-check headless smoke test (server must be running)
```

The site is a single-page app with clean URLs, so it **must be served over HTTP** —
opening `index.html` with `file://` will not work.

---

## Folder structure

```
.
├── index.html              App shell: header, routes, chat, modals, footer
├── 404.html                Static 404 for hosts that need one
├── manifest.json           PWA manifest
├── sw.js                   Service worker (app-shell cache, API never cached)
├── robots.txt
├── sitemap.xml
│
├── css/
│   └── site.css            Compiled + minified output (do not edit by hand)
│
├── src/
│   ├── input.css           Tailwind entry: theme tokens + imports
│   └── css/
│       ├── base.css        Tokens, reset, typography, hero, prose, effects
│       ├── components.css  Header, nav, buttons, cards, forms, modals, footer
│       ├── article.css     Case cards and the single case-file layout
│       └── chat.css        Assistant panel
│
├── js/
│   ├── app.js              Bootstrap and page-level wiring
│   ├── config.js           Runtime config (no secrets)
│   ├── router.js           One router: clean URLs, legacy hashes, 404
│   ├── articles.js         Index loading, cards, case renderer, SEO, sharing
│   ├── chatbot.js          Streaming chat client
│   ├── auth.js             Supabase auth (REST, no SDK)
│   ├── submissions.js      Community submissions + local-draft fallback
│   ├── effects.js          Atmosphere and "reduce effects" switch
│   └── utils.js            DOM, storage, throttling helpers
│
├── data/
│   ├── articles.json       Case metadata index (sections, categories, statuses)
│   └── articles/*.md       Article bodies, lazily fetched
│
├── assets/
│   ├── brand/              logo.png, logo.webp, favicon.png
│   ├── icons/              icon-180/192/512.png (PWA + Apple touch)
│   └── social/             og-cover.png/.webp
│
├── api/
│   ├── chat.js             Vercel/Netlify-compatible chat endpoint
│   └── _shared/
│       ├── chat-core.js    Prompt, streaming, rate limiting
│       └── knowledge.js    Server-side archive knowledge base
│
├── netlify/functions/      Netlify adapter
├── functions/api/          Cloudflare Pages adapter
│
├── tools/
│   ├── serve.mjs           Local dev server + SSE mock for /api/chat
│   ├── smoke-test.mjs      jsdom test suite (npm test)
│   └── build-assets.py     Logo → web assets pipeline
│
└── _backup/                Original single-file site + original logo (reference only)
```

---

## Editing content

1. Add `data/articles/<slug>.md` (Markdown).
2. Add an entry to `data/articles.json` with the same `slug` and a `bodyFile`
   of `data/articles/<slug>.md`.
3. Add the URL to `sitemap.xml`.

Fields used by the UI: `id`, `slug`, `title`, `caseNumber`, `caseRef`,
`category`, `status`, `summary`, `bodyFile`, `badges`, `location`, `date`,
`author`, `featured`, `contentWarning`.

Status values: `open`, `unsolved`, `debunked`.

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

- **Vercel** — `vercel.json` (functions + headers + SPA rewrite)
- **Netlify** — `netlify.toml` + `_redirects` + `_headers`
- **Cloudflare Pages** — `functions/api/chat.js`

Before launch, replace the placeholder domain in `js/config.js` (`SITE.url`)
and in `sitemap.xml` / `robots.txt`.

---

## Notes

- Article bodies were rewritten as Markdown for this rebuild; titles, case
  numbers, badges and summaries were preserved from the original site.
- No phone numbers, API keys or other secrets are shipped to the browser.
