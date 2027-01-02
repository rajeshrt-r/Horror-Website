/**
 * articles.js - the case-file data layer.
 *
 * Metadata for every case file lives in data/articles.json.
 * The prose itself lives in data/articles/<slug>.md and is fetched lazily
 * (only when a visitor actually opens a case file), which keeps the first
 * paint small and lets an editor rewrite a case body without touching JSON.
 */

import { $, $$, el, mdToHtml, highlightMatch, formatDate, readingTime, copyToClipboard, safeUrl } from "./utils.js";
import { SITE, siteBase } from "./config.js";

const INDEX_URL = "/data/articles.json";

/**
 * Body files are stored relative to the site root. Resolve them absolutely:
 * a deep link such as /case/blackwood-house must not fetch
 * /case/data/articles/blackwood-house.md.
 */
function bodyUrl(article) {
  const file = String(article?.bodyFile || "");
  return file.startsWith("/") ? file : `/${file}`;
}

let indexPromise = null;
let indexData = null;

/* ------------------------------------------------------------------ *
 * Loading
 * ------------------------------------------------------------------ */

/** Load (and cache) the case-file index. */
export function loadIndex() {
  if (indexPromise) return indexPromise;
  indexPromise = fetch(INDEX_URL, { cache: "no-cache" })
    .then((res) => {
      if (!res.ok) throw new Error(`Index request failed (${res.status})`);
      return res.json();
    })
    .then((data) => {
      indexData = data;
      return data;
    })
    .catch((err) => {
      indexPromise = null;
      throw err;
    });
  return indexPromise;
}

export function getIndex() {
  return indexData;
}

export function getArticles() {
  return (indexData && indexData.articles) || [];
}

export function getSections() {
  return (indexData && indexData.sections) || [];
}

export function getCategories() {
  return (indexData && indexData.categories) || [];
}

export function getStatuses() {
  return (indexData && indexData.statuses) || [];
}

export function getArticleById(id) {
  if (!id) return null;
  return getArticles().find((a) => a.id === id) || null;
}

export function getArticleBySlug(slug) {
  if (!slug) return null;
  return getArticles().find((a) => a.slug === slug) || null;
}

export function articlePath(article) {
  return article ? `/case/${article.slug}` : "/articles";
}

/* ------------------------------------------------------------------ *
 * Body loading (lazy)
 * ------------------------------------------------------------------ */

const bodyCache = new Map();

/** Fetch + render the Markdown body of a case file. */
export async function loadBody(article) {
  if (!article || !article.bodyFile) return "";
  if (bodyCache.has(article.slug)) return bodyCache.get(article.slug);

  const res = await fetch(bodyUrl(article), { cache: "no-cache" });
  if (!res.ok) throw new Error(`Could not load case file body (${res.status})`);
  const markdown = await res.text();
  const html = mdToHtml(markdown);
  bodyCache.set(article.slug, html);
  return html;
}

/* ------------------------------------------------------------------ *
 * Search
 * ------------------------------------------------------------------ */

function searchableText(article) {
  return [
    article.title,
    article.summary,
    article.categoryLabel,
    article.location,
    article.author,
    (article.tags || []).join(" "),
    (article.badges || []).join(" "),
    article.caseRef,
    article.fictional ? "fictional" : "",
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

/** Score an article against a free-text query. 0 = no match. */
export function scoreArticle(article, query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return 1;

  const title = String(article.title || "").toLowerCase();
  const summary = String(article.summary || "").toLowerCase();
  const tags = (article.tags || []).join(" ").toLowerCase();
  const haystack = searchableText(article);

  let score = 0;
  if (title.includes(q)) score += 10;
  if (title.startsWith(q)) score += 6;
  if (tags.includes(q)) score += 5;
  if (summary.includes(q)) score += 3;
  if (haystack.includes(q)) score += 1;

  // every word must appear somewhere (AND semantics) unless we already matched
  const words = q.split(/\s+/).filter(Boolean);
  if (words.length > 1 && words.every((w) => haystack.includes(w))) score += 4;

  return score;
}

/** Search + filter the archive. */
export function queryArticles({ query = "", category = "all", status = "all", tag = "all" } = {}) {
  let list = getArticles().slice();

  if (category && category !== "all") list = list.filter((a) => a.category === category);
  // "fictional" is a cross-cutting classification, not a narrative status:
  // it filters on the article's fictional flag rather than a.status.
  if (status === "fictional") list = list.filter((a) => a.fictional === true);
  else if (status && status !== "all") list = list.filter((a) => a.status === status);
  if (tag && tag !== "all") list = list.filter((a) => (a.tags || []).includes(tag));

  const q = String(query || "").trim();
  if (q) {
    list = list
      .map((a) => ({ a, score: scoreArticle(a, q) }))
      .filter((entry) => entry.score > 0)
      .sort((x, y) => y.score - x.score || x.a.caseNumber - y.a.caseNumber)
      .map((entry) => entry.a);
  } else {
    list.sort((x, y) => x.caseNumber - y.caseNumber);
  }

  return list;
}

/** Top suggestions for the header search box. */
export function suggestArticles(query, limit = 6) {
  const q = String(query || "").trim();
  if (!q) return [];
  return getArticles()
    .map((a) => ({ a, score: scoreArticle(a, q) }))
    .filter((e) => e.score > 0)
    .sort((x, y) => y.score - x.score)
    .slice(0, limit)
    .map((e) => e.a);
}

/** All unique tags in the archive, sorted. */
export function allTags() {
  const set = new Set();
  getArticles().forEach((a) => (a.tags || []).forEach((t) => set.add(t)));
  return Array.from(set).sort();
}

/* ------------------------------------------------------------------ *
 * Rendering: article cards
 * ------------------------------------------------------------------ */

export function statusMeta(statusId) {
  const found = getStatuses().find((s) => s.id === statusId);
  return found || { id: statusId, label: statusId, icon: "•" };
}

export function renderArticleCard(article) {
  const status = statusMeta(article.status);
  const cardBadges = (article.badges || []).filter(
    (b) => String(b).toLowerCase() !== String(status.label).toLowerCase()
  );
  const card = el("a", {
    class: `card card-hover article-card${article.featured ? " is-featured" : ""}`,
    href: articlePath(article),
    "data-slug": article.slug,
    "data-category": article.category,
    "data-status": article.status,
  });

  const index = el("div", { class: "card-index" }, [
    el("span", { text: `Case File #${String(article.caseNumber).padStart(3, "0")}` }),
    el("span", {}, [
      article.fictional ? el("span", { class: "badge badge-fictional", text: "Fictional" }) : null,
      el("span", { class: `badge badge-status-${article.status}`, text: status.label }),
    ]),
  ]);

  const tags = el(
    "div",
    { class: "card-tags" },
    cardBadges.map((b) => el("span", { class: "badge", text: b }))
  );

  const title = el("h3", { class: "card-title", text: article.title });
  const summary = el("p", { class: "card-summary", text: article.summary });

  const footer = el("div", { class: "card-footer" }, [
    el("span", { text: article.location || "—" }),
    el("span", { text: formatDate(article.date) }),
  ]);

  card.append(index, tags, title, summary, footer);
  return card;
}

const GRID_PAGE_SIZE = 12;

/** Previous / next pager shown only when a grid has multiple pages. */
function renderPager(total, page, totalPages, go) {
  return el("nav", { class: "grid-pager", "aria-label": "Pagination" }, [
    el("span", { class: "pager-info", text: `${total} files · page ${page} of ${totalPages}` }),
    el("div", { class: "pager-controls" }, [
      el("button", {
        class: "btn-outline btn-sm",
        type: "button",
        text: "← Newer",
        disabled: page <= 1,
        onclick: () => go(page - 1),
      }),
      el("button", {
        class: "btn-outline btn-sm",
        type: "button",
        text: "Older →",
        disabled: page >= totalPages,
        onclick: () => go(page + 1),
      }),
    ]),
  ]);
}

/** Render the case-file grid into a container. */
export function renderArticleGrid(container, filters = {}, page = 1) {
  if (!container) return [];
  const results = queryArticles(filters);
  container.textContent = "";

  if (!results.length) {
    container.append(
      el("div", { class: "empty-state" }, [
        el("div", { class: "empty-title", text: "No Case Files Found" }),
        el("p", {
          class: "empty-text",
          text:
            "Nothing in the archive matches that search. Try a different keyword, or clear the filters.",
        }),
      ])
    );
    return results;
  }

  const totalPages = Math.max(1, Math.ceil(results.length / GRID_PAGE_SIZE));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const visible =
    results.length > GRID_PAGE_SIZE
      ? results.slice((safePage - 1) * GRID_PAGE_SIZE, safePage * GRID_PAGE_SIZE)
      : results;

  const grid = el("div", { class: "article-grid" });
  visible.forEach((article) => grid.append(renderArticleCard(article)));
  container.append(grid);

  if (totalPages > 1) {
    container.append(
      renderPager(results.length, safePage, totalPages, (p) =>
        renderArticleGrid(container, filters, p)
      )
    );
  }
  return results;
}

/* ------------------------------------------------------------------ *
 * Rendering: a single case file
 * ------------------------------------------------------------------ */

function buildToc(markdown) {
  const headings = [];
  const usedIds = new Set();
  const re = /^(#{2,3})\s+(.+)$/gm;
  let match;
  while ((match = re.exec(markdown)) !== null) {
    const text = match[2].trim();
    let id = `sec-${text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")}`;
    // two headings can slugify to the same id - keep them unique
    let n = 2;
    const base = id;
    while (usedIds.has(id)) id = `${base}-${n++}`;
    usedIds.add(id);
    headings.push({ level: match[1].length, text, id });
  }
  return headings;
}

function infoboxRow(label, value) {
  if (!value) return null;
  return [el("dt", { text: label }), el("dd", { text: value })];
}

/** Infobox row whose value is a DOM node (links, lists) instead of text. */
function infoboxNodeRow(label, node) {
  if (!node) return null;
  return [el("dt", { text: label }), el("dd", {}, [node])];
}

/** Pick related case files: explicit `related` ids first, then same-section
 *  and shared-tag matches, so every file always has cross-links. */
function relatedArticles(article, limit = 4) {
  const picked = [];
  const seen = new Set([article.id]);
  const push = (a) => {
    if (a && !seen.has(a.id) && picked.length < limit) {
      seen.add(a.id);
      picked.push(a);
    }
  };

  (article.related || []).forEach((id) => push(getArticleById(id)));
  getArticles()
    .filter((a) => a.category === article.category)
    .forEach(push);
  const tags = new Set(article.tags || []);
  getArticles()
    .filter((a) => (a.tags || []).some((t) => tags.has(t)))
    .forEach(push);

  return picked;
}

export async function renderCaseFile(slug, mount) {
  const article = getArticleBySlug(slug);
  if (!mount) return null;

  if (!article) {
    mount.textContent = "";
    mount.append(
      el("div", { class: "empty-state" }, [
        el("div", { class: "empty-title", text: "Case File Not Found" }),
        el("p", { class: "empty-text", text: "That case file is not in the archive." }),
        el("p", { class: "empty-text", style: "margin-top:1rem" }, [
          el("a", { class: "btn-outline", href: "/articles", text: "Back to Case Files" }),
        ]),
      ])
    );
    return null;
  }

  const status = statusMeta(article.status);
  const category = getCategories().find((c) => c.id === article.category);
  // Badges sometimes repeat the status ("Unsolved" + status Unsolved).
  const badges = (article.badges || []).filter(
    (b) => String(b).toLowerCase() !== String(status.label).toLowerCase()
  );

  mount.textContent = "";

  /* --- header --- */
  const breadcrumb = el("nav", { class: "case-breadcrumb", "aria-label": "Breadcrumb" }, [
    el("a", { href: "/", text: "Archive" }),
    el("span", { class: "sep", text: "/" }),
    el("a", { href: "/articles", text: "Case Files" }),
    el("span", { class: "sep", text: "/" }),
    el("span", { text: article.title }),
  ]);

  const metaRow = el("div", { class: "case-meta-row" }, [
    ...badges.map((b) => el("span", { class: "badge", text: b })),
    el("span", { class: `badge badge-status-${article.status}`, text: status.label }),
    el("span", { class: "case-number", text: `Case File #${String(article.caseNumber).padStart(3, "0")}` }),
  ]);

  const header = el("header", { class: "case-header" }, [
    breadcrumb,
    metaRow,
    el("h1", { class: "case-title", text: article.title }),
    el("p", { class: "case-summary", text: article.summary }),
    el("div", { class: "case-byline" }, [
      el("span", { text: formatDate(article.date) }),
      el("span", { text: article.location || "Location withheld" }),
      el("span", { text: article.author || "RKS Archive Team" }),
      el("span", { text: article.caseRef || "" }),
    ]),
  ]);

  /* --- content warning --- */
  if (article.contentWarning) {
    mount.append(
      el("div", { class: "content-warning", role: "note" }, [
        el("span", { text: "!", "aria-hidden": "true" }),
        el("p", {
          style: "margin:0",
          text:
            "Content warning: this case file discusses disappearance, distressing events and implied harm. Reader discretion is advised.",
        }),
      ])
    );
  }

  /* --- fictional label --- */
  if (article.fictional) {
    mount.append(
      el("div", { class: "fictional-banner", role: "note" }, [
        el("span", { text: "F", "aria-hidden": "true" }),
        el("p", {
          style: "margin:0",
          text:
            "Fictional case file. This story is invented for the archive — it is not a real documented event, and none of the people, places or records described actually exist.",
        }),
      ])
    );
  }

  /* --- layout --- */
  const infobox = el("aside", { class: "case-infobox" });
  const body = el("div", { class: "case-body prose-body" });
  const layout = el("div", { class: "case-layout" }, [infobox, body]);
  mount.append(header, layout);

  const list = el("dl", { class: "infobox-list" });
  const sectionNode = category
    ? el("a", { href: category.path || `/${article.category}`, text: category.label })
    : null;
  const sources = Array.isArray(article.sources) ? article.sources.filter(Boolean) : [];
  const sourcesNode = sources.length
    ? el(
        "ul",
        { class: "infobox-sources" },
        sources.map((s) => {
          const url = safeUrl(s);
          const external = url && /^https?:\/\//i.test(url);
          return el("li", {}, [
            external
              ? el("a", { href: url, target: "_blank", rel: "noopener noreferrer", text: s })
              : el("span", { text: s }),
          ]);
        })
      )
    : null;

  [
    infoboxRow("Title", article.title),
    infoboxRow("Case ref", article.caseRef),
    infoboxRow("Status", status.label),
    infoboxRow("Classification", article.fictional ? "Fictional" : "Documented"),
    infoboxNodeRow("Section", sectionNode),
    infoboxRow("Location", article.location),
    infoboxRow("Date", formatDate(article.date)),
    infoboxRow("Filed by", article.author),
    infoboxNodeRow("Sources", sourcesNode),
  ]
    .filter(Boolean)
    .forEach((row) => list.append(...row));

  infobox.append(
    el("h2", { class: "infobox-title", text: "Case Data" }),
    list
  );

  const tocHost = el("div", { class: "case-toc" });
  infobox.append(tocHost);

  /* --- load body --- */
  body.append(
    el("div", { class: "article-loading" }, [
      el("span", { class: "spinner", "aria-hidden": "true" }),
      el("span", { text: "Retrieving case file…" }),
    ])
  );

  let html = "";
  let markdown = "";
  try {
    const res = await fetch(bodyUrl(article), { cache: "no-cache" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    markdown = await res.text();
    html = mdToHtml(markdown);
  } catch (err) {
    body.textContent = "";
    body.append(
      el("div", { class: "empty-state" }, [
        el("div", { class: "empty-title", text: "Case File Unavailable" }),
        el("p", {
          class: "empty-text",
          text: `The body of this case file could not be loaded (${err.message}). Please try again.`,
        }),
      ])
    );
    return article;
  }

  body.textContent = "";
  body.innerHTML = html;

  // add ids to headings so the table of contents can link to them
  const headings = buildToc(markdown);
  const rendered = $$("h2, h3", body);
  rendered.forEach((h, i) => {
    const meta = headings[i];
    if (meta) h.id = meta.id;
  });

  if (headings.length) {
    const toc = el("ol");
    headings.forEach((h) => {
      toc.append(
        el("li", {}, [el("a", { href: `#${h.id}`, text: h.text, "data-toc": h.id })])
      );
    });
    tocHost.append(el("h2", { class: "infobox-title", text: "In this file" }), toc);
  }

  /* --- tags --- */
  // Real links (not dead buttons) so they work with the keyboard and the
  // SPA router intercepts them like any other internal navigation.
  const tagRow = el("div", { class: "case-tags" }, [
    el("span", { class: "tags-label", text: "Tags" }),
    ...(article.tags || []).map((t) =>
      el("a", {
        class: "tag-pill tag-btn",
        href: `/articles?tag=${encodeURIComponent(t)}`,
        "data-tag": t,
        text: t,
      })
    ),
  ]);
  mount.append(tagRow);

  /* --- share --- */
  const share = el("div", { class: "case-share" }, [
    el("span", { class: "share-label", text: "Share" }),
    el("a", {
      class: "share-btn",
      href: `https://twitter.com/intent/tweet?text=${encodeURIComponent(article.title)}&url=${encodeURIComponent(
        siteBase() + articlePath(article)
      )}`,
      target: "_blank",
      rel: "noopener noreferrer",
      text: "𝕏 Post",
    }),
    el("a", {
      class: "share-btn",
      href: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(
        siteBase() + articlePath(article)
      )}`,
      target: "_blank",
      rel: "noopener noreferrer",
      text: "Share",
    }),
    el("button", {
      class: "share-btn",
      type: "button",
      text: "Copy link",
      onclick: async (e) => {
        const ok = await copyToClipboard(window.location.href);
        const status = e.currentTarget.parentElement.querySelector(".share-status");
        if (status) {
          status.textContent = ok ? "Link copied" : "Copy failed - select the address bar";
          setTimeout(() => (status.textContent = ""), 2500);
        }
      },
    }),
    el("span", { class: "share-status", role: "status", "aria-live": "polite" }),
  ]);
  mount.append(share);

  /* --- prev / next --- */
  const ordered = getArticles().slice().sort((a, b) => a.caseNumber - b.caseNumber);
  const idx = ordered.findIndex((a) => a.id === article.id);
  const prev = idx > 0 ? ordered[idx - 1] : null;
  const next = idx >= 0 && idx < ordered.length - 1 ? ordered[idx + 1] : null;

  const pager = el("nav", { class: "case-pager", "aria-label": "Case file navigation" });
  if (prev) {
    pager.append(
      el("a", { href: articlePath(prev) }, [
        el("span", { class: "pager-label", text: "← Previous case" }),
        el("span", { class: "pager-title", text: prev.title }),
      ])
    );
  }
  if (next) {
    pager.append(
      el("a", { class: "pager-next", href: articlePath(next) }, [
        el("span", { class: "pager-label", text: "Next case →" }),
        el("span", { class: "pager-title", text: next.title }),
      ])
    );
  }
  if (pager.children.length) mount.append(pager);

  /* --- related --- */
  const related = relatedArticles(article);

  if (related.length) {
    const relatedSection = el("section", { class: "case-related" }, [
      el("h2", { text: "Related Case Files" }),
      el("div", { class: "article-grid" }, related.map(renderArticleCard)),
    ]);
    mount.append(relatedSection);
  }

  return article;
}

/* ------------------------------------------------------------------ *
 * Page metadata (title / meta description / OG / schema)
 * ------------------------------------------------------------------ */

export function applyArticleMeta(article) {
  if (!article) return;
  const title = `${article.title} | ${SITE.name}`;
  const url = siteBase() + articlePath(article);

  document.title = title;

  // Upsert: create the tag when the static HTML does not ship it
  // (og:url, twitter:url, article:* are only needed on case pages).
  const setMeta = (selector, value, attr = "content") => {
    let node = document.querySelector(selector);
    if (!node) {
      const m = selector.match(/^(meta)\[(name|property)="([^"]+)"\]$/);
      if (!m) return;
      node = el("meta", { [m[2]]: m[3] });
      document.head.append(node);
    }
    node.setAttribute(attr, value);
  };

  setMeta('meta[name="description"]', article.summary);
  setMeta('meta[property="og:title"]', title);
  setMeta('meta[property="og:description"]', article.summary);
  setMeta('meta[property="og:url"]', url);
  setMeta('meta[property="og:type"]', "article");
  setMeta('meta[name="twitter:title"]', title);
  setMeta('meta[name="twitter:description"]', article.summary);
  setMeta('meta[name="twitter:url"]', url);
  setMeta('meta[property="article:published_time"]', article.date);
  setMeta('meta[property="article:section"]', article.categoryLabel || article.category);
  setMeta('meta[property="og:image:alt"]', `${article.title} — ${SITE.name}`);

  let canonical = document.querySelector('link[rel="canonical"]');
  if (!canonical) {
    canonical = el("link", { rel: "canonical" });
    document.head.append(canonical);
  }
  canonical.setAttribute("href", url);

  let schema = document.querySelector('script[data-rks="article-schema"]');
  if (!schema) {
    schema = el("script", { type: "application/ld+json", "data-rks": "article-schema" });
    document.head.append(schema);
  }
  schema.textContent = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "Article",
    headline: article.title,
    description: article.summary,
    articleSection: article.categoryLabel || article.category,
    datePublished: article.date,
    author: { "@type": "Organization", name: article.author || SITE.name },
    publisher: {
      "@type": "Organization",
      name: SITE.name,
      url: siteBase(),
    },
    mainEntityOfPage: url,
    keywords: (article.tags || []).join(", "),
    inLanguage: SITE.locale || "en",
    image: `${siteBase()}/assets/social/og-cover.png`,
    isAccessibleForFree: true,
  });
}

export function applySectionMeta(section) {
  if (!section) return;
  const title = `${section.title} | ${SITE.name}`;
  document.title = title;

  const setMeta = (selector, value) => {
    let node = document.querySelector(selector);
    if (!node) {
      const m = selector.match(/^(meta)\[(name|property)="([^"]+)"\]$/);
      if (!m) return;
      node = el("meta", { [m[2]]: m[3] });
      document.head.append(node);
    }
    node.setAttribute("content", value);
  };

  const pageUrl = siteBase() + section.path;
  setMeta('meta[name="description"]', section.description || SITE.description);
  setMeta('meta[property="og:title"]', title);
  setMeta('meta[property="og:description"]', section.description || SITE.description);
  setMeta('meta[property="og:type"]', "website");
  setMeta('meta[property="og:url"]', pageUrl);
  setMeta('meta[name="twitter:title"]', title);
  setMeta('meta[name="twitter:description"]', section.description || SITE.description);
  setMeta('meta[name="twitter:url"]', pageUrl);

  let canonical = document.querySelector('link[rel="canonical"]');
  if (!canonical) {
    canonical = el("link", { rel: "canonical" });
    document.head.append(canonical);
  }
  canonical.setAttribute("href", pageUrl);

  const schema = document.querySelector('script[data-rks="article-schema"]');
  if (schema) schema.remove();

  // article:* tags only make sense on case pages - drop stale ones
  $$("meta[property^='article:']").forEach((n) => n.remove());
  setMeta('meta[property="og:image:alt"]', `${SITE.name} archive cover`);
}

/* ------------------------------------------------------------------ *
 * Site-wide search suggestions
 *
 * suggestArticles() only knows case files. The home-page search bar
 * should find "anything on the website", so suggestSite() merges in the
 * archive sections (About, Unsolved, Paranormal, Dark Archives, Case
 * Files) scored the same way.
 * ------------------------------------------------------------------ */

export function suggestSite(query, limit = 6) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return [];

  const items = [];

  getSections().forEach((s) => {
    const title = String(s.title || "").toLowerCase();
    const desc = String(s.description || "").toLowerCase();
    let score = 0;
    if (title.includes(q)) score += 10;
    if (title.startsWith(q)) score += 6;
    if (desc.includes(q)) score += 2;
    if (score > 0) items.push({ kind: "section", section: s, score });
  });

  getArticles().forEach((a) => {
    const score = scoreArticle(a, q);
    if (score > 0) items.push({ kind: "case", article: a, score });
  });

  return items.sort((x, y) => y.score - x.score).slice(0, limit);
}

/* ------------------------------------------------------------------ *
 * Search box suggestions (header + home page)
 * ------------------------------------------------------------------ */

export function initSearchBox(inputSel = "#headerSearchInput", panelSel = "#searchSuggestions") {
  const input = $(inputSel);
  const panel = $(panelSel);
  if (!input || !panel) return;

  const render = () => {
    const q = input.value.trim();
    panel.textContent = "";
    if (!q) {
      panel.hidden = true;
      input.setAttribute("aria-expanded", "false");
      return;
    }
    const results = suggestSite(q, 6);
    if (!results.length) {
      panel.append(
        el("div", { class: "suggestion-item", style: "cursor:default" }, [
          el("span", { text: "Nothing matches that search" }),
        ])
      );
    } else {
      results.forEach((hit) => {
        if (hit.kind === "section") {
          const s = hit.section;
          const item = el(
            "a",
            { class: "suggestion-item", href: s.path, role: "option" },
            [
              el("span", { text: "§", "aria-hidden": "true" }),
              el("span", {}, [
                el("strong", {
                  html: highlightMatch(s.title, q),
                  style: "display:block;font-size:0.85rem",
                }),
                el("span", {
                  text: "Site section",
                  style: "font-size:0.7rem;color:var(--ash);font-family:var(--font-mono)",
                }),
              ]),
            ]
          );
          panel.append(item);
          return;
        }

        const article = hit.article;
        const item = el(
          "a",
          { class: "suggestion-item", href: articlePath(article), role: "option" },
          [
            el("span", { text: "▣", "aria-hidden": "true" }),
            el("span", {}, [
              el("strong", {
                html: highlightMatch(article.title, q),
                style: "display:block;font-size:0.85rem",
              }),
              el("span", {
                text: `${article.caseRef || ""} · ${article.categoryLabel || ""}`,
                style: "font-size:0.7rem;color:var(--ash);font-family:var(--font-mono)",
              }),
            ]),
          ]
        );
        panel.append(item);
      });
      panel.append(
        el("a", {
          class: "suggestion-item",
          href: `/articles?q=${encodeURIComponent(q)}`,
          style: "justify-content:center;font-size:0.75rem",
          text: `See all results for "${q}"`,
        })
      );
    }
    panel.hidden = false;
    input.setAttribute("aria-expanded", "true");
  };

  const closePanel = () => {
    panel.hidden = true;
    input.setAttribute("aria-expanded", "false");
  };

  input.addEventListener("input", render);
  input.addEventListener("focus", render);
  input.addEventListener("keydown", (e) => {
    const items = $$(".suggestion-item", panel);
    const active = items.findIndex((n) => n === document.activeElement);

    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (panel.hidden || !items.length) return;
      const next =
        e.key === "ArrowDown"
          ? (active + 1) % items.length
          : (active - 1 + items.length) % items.length;
      items[next].focus();
      return;
    }
    if (e.key === "Escape") {
      closePanel();
      input.blur();
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const q = input.value.trim();
      if (q) {
        closePanel();
        // SPA navigation - a full reload would lose chat/history state.
        import("./router.js").then(({ navigate }) =>
          navigate(`/articles?q=${encodeURIComponent(q)}`)
        );
      }
    }
  });

  // suggestion items are buttons/links: Enter/Space already activate them.
  // Tabbing away closes the panel.
  panel.addEventListener("focusout", (e) => {
    if (!panel.contains(e.relatedTarget) && e.relatedTarget !== input) closePanel();
  });

  document.addEventListener("click", (e) => {
    if (!panel.contains(e.target) && e.target !== input) closePanel();
  });
}
