/**
 * articles.js - the case-file data layer.
 *
 * Metadata for every case file lives in data/articles.json.
 * The prose itself lives in data/articles/<slug>.md and is fetched lazily
 * (only when a visitor actually opens a case file), which keeps the first
 * paint small and lets an editor rewrite a case body without touching JSON.
 */

import { $, $$, el, escapeHtml, mdToHtml, highlightMatch, formatDate, readingTime, copyToClipboard, safeUrl } from "./utils.js";
import { SITE } from "./config.js";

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
  if (status && status !== "all") list = list.filter((a) => a.status === status);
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
    el("span", { class: `badge badge-status-${article.status}`, text: status.label }),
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

/** Render the case-file grid into a container. */
export function renderArticleGrid(container, filters = {}) {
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

  const grid = el("div", { class: "article-grid" });
  results.forEach((article) => grid.append(renderArticleCard(article)));
  container.append(grid);
  return results;
}

/* ------------------------------------------------------------------ *
 * Rendering: a single case file
 * ------------------------------------------------------------------ */

function buildToc(markdown) {
  const headings = [];
  const re = /^(#{2,3})\s+(.+)$/gm;
  let match;
  while ((match = re.exec(markdown)) !== null) {
    const text = match[2].trim();
    const id = `sec-${text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")}`;
    headings.push({ level: match[1].length, text, id });
  }
  return headings;
}

function infoboxRow(label, value) {
  if (!value) return null;
  return [el("dt", { text: label }), el("dd", { text: value })];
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

  /* --- layout --- */
  const infobox = el("aside", { class: "case-infobox" });
  const body = el("div", { class: "case-body prose-body" });
  const layout = el("div", { class: "case-layout" }, [infobox, body]);
  mount.append(header, layout);

  const list = el("dl", { class: "infobox-list" });
  [
    infoboxRow("Case ref", article.caseRef),
    infoboxRow("Status", status.label),
    infoboxRow("Section", category ? category.label : article.categoryLabel || ""),
    infoboxRow("Location", article.location),
    infoboxRow("Date", formatDate(article.date)),
    infoboxRow("Filed by", article.author),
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
          text: `The body of this case file could not be loaded (${escapeHtml(err.message)}). Please try again.`,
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
  const tagRow = el("div", { class: "case-tags" }, [
    el("span", { class: "tags-label", text: "Tags" }),
    ...(article.tags || []).map((t) =>
      el("button", {
        class: "tag-pill tag-btn",
        type: "button",
        "data-tag": t,
        text: t,
        "aria-label": `Filter by tag ${t}`,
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
        SITE.url + articlePath(article)
      )}`,
      target: "_blank",
      rel: "noopener noreferrer",
      text: "𝕏 Post",
    }),
    el("a", {
      class: "share-btn",
      href: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(
        SITE.url + articlePath(article)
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
  const related = (article.related || [])
    .map((id) => getArticleById(id))
    .filter(Boolean);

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
  const url = SITE.url + articlePath(article);

  document.title = title;

  const setMeta = (selector, value, attr = "content") => {
    const node = document.querySelector(selector);
    if (node) node.setAttribute(attr, value);
  };

  setMeta('meta[name="description"]', article.summary);
  setMeta('meta[property="og:title"]', title);
  setMeta('meta[property="og:description"]', article.summary);
  setMeta('meta[property="og:url"]', url);
  setMeta('meta[property="og:type"]', "article");
  setMeta('meta[name="twitter:title"]', title);
  setMeta('meta[name="twitter:description"]', article.summary);
  setMeta('meta[name="twitter:url"]', url);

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
      url: SITE.url,
    },
    mainEntityOfPage: url,
    keywords: (article.tags || []).join(", "),
    isAccessibleForFree: true,
  });
}

export function applySectionMeta(section) {
  if (!section) return;
  const title = `${section.title} | ${SITE.name}`;
  document.title = title;

  const setMeta = (selector, value) => {
    const node = document.querySelector(selector);
    if (node) node.setAttribute("content", value);
  };

  setMeta('meta[name="description"]', section.description || SITE.description);
  setMeta('meta[property="og:title"]', title);
  setMeta('meta[property="og:description"]', section.description || SITE.description);
  setMeta('meta[property="og:type"]', "website");
  setMeta('meta[name="twitter:title"]', title);
  setMeta('meta[name="twitter:description"]', section.description || SITE.description);

  let canonical = document.querySelector('link[rel="canonical"]');
  if (!canonical) {
    canonical = el("link", { rel: "canonical" });
    document.head.append(canonical);
  }
  canonical.setAttribute("href", SITE.url + section.path);

  const schema = document.querySelector('script[data-rks="article-schema"]');
  if (schema) schema.remove();
}

/* ------------------------------------------------------------------ *
 * Header search suggestions
 * ------------------------------------------------------------------ */

export function initSearchBox() {
  const input = $("#headerSearchInput");
  const panel = $("#searchSuggestions");
  if (!input || !panel) return;

  const render = () => {
    const q = input.value.trim();
    panel.textContent = "";
    if (!q) {
      panel.hidden = true;
      return;
    }
    const results = suggestArticles(q, 6);
    if (!results.length) {
      panel.append(
        el("div", { class: "suggestion-item", style: "cursor:default" }, [
          el("span", { text: "No matching case file" }),
        ])
      );
    } else {
      results.forEach((article) => {
        const item = el(
          "button",
          { class: "suggestion-item", type: "button", role: "option" },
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
        item.addEventListener("click", () => {
          panel.hidden = true;
          input.value = "";
          window.location.href = articlePath(article);
        });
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
  };

  input.addEventListener("input", render);
  input.addEventListener("focus", render);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      panel.hidden = true;
      input.blur();
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const q = input.value.trim();
      if (q) {
        panel.hidden = true;
        window.location.href = `/articles?q=${encodeURIComponent(q)}`;
      }
    }
  });

  document.addEventListener("click", (e) => {
    if (!panel.contains(e.target) && e.target !== input) panel.hidden = true;
  });
}
