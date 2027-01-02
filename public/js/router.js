/**
 * router.js - the single router for the whole site.
 *
 * Clean URLs
 *   /                     home
 *   /about                about us
 *   /unsolved             unsolved mysteries
 *   /paranormal           paranormal files
 *   /dark-archives        dark archives
 *   /articles             case file index (supports ?q= &category= &status= &tag=)
 *   /case/<slug>          a single case file
 *   /user-article/<id>    a community submitted case file
 *   /dashboard            author dashboard (requires author role)
 *   /login                sign in / sign up page
 *
 * Legacy hashes (#home, #article-blackwood, ...) are mapped to the clean
 * paths above so old bookmarks and search results keep working.
 */

import { $, $$, el } from "./utils.js";
import { LEGACY_HASH_ROUTES } from "./config.js";
import {
  loadIndex,
  getSections,
  renderArticleGrid,
  renderCaseFile,
  applyArticleMeta,
  applySectionMeta,
  queryArticles,
  allTags,
  getCategories,
  getStatuses,
} from "./articles.js";
import { renderCommunityList } from "./submissions.js";
import { renderDashboard, renderLoginPage } from "./dashboard.js";

/**
 * `view` matches the `data-route` attribute of a <section> in index.html.
 * `key` matches an entry in data/articles.json -> sections[].id
 */
const routes = {
  "/": { key: "home", view: "/" },
  "/about": { key: "about", view: "/about" },
  "/unsolved": { key: "unsolved", view: "/unsolved" },
  "/paranormal": { key: "paranormal", view: "/paranormal" },
  "/dark-archives": { key: "darkarchives", view: "/dark-archives" },
  "/articles": { key: "articles", view: "/articles" },
  "/case": { key: "articles", view: "/case" },
  "/user-article": { key: "articles", view: "/user-article" },
  "/dashboard": { key: "dashboard", view: "/dashboard" },
  "/login": { key: "login", view: "/login" },
  "/auth/callback": { key: "auth-callback", view: "/auth/callback" },
  "/404": { key: "notfound", view: "/404" },
};

let currentPath = null;
let communityRenderer = null;

/** Lets the submissions module plug a renderer into the router. */
export function registerCommunityRenderer(fn) {
  communityRenderer = fn;
}

function normalise(pathname) {
  let path = pathname || "/";
  if (!path.startsWith("/")) path = `/${path}`;
  path = path.replace(/\/+$/, "");
  if (!path) path = "/";
  return path;
}

/** Map a legacy hash (or unknown hash) onto a clean path. */
export function hashToPath(hash) {
  const key = String(hash || "").replace(/^#/, "");
  if (!key) return "/";
  if (LEGACY_HASH_ROUTES[key]) return LEGACY_HASH_ROUTES[key];
  if (key.startsWith("article-")) return `/case/${key.slice("article-".length)}`;
  if (key.startsWith("user-article-")) return `/user-article/${key.slice("user-article-".length)}`;
  return "/404";
}

/** Split a path into its route pattern and parameters. */
function matchRoute(path) {
  if (routes[path]) return { route: routes[path], params: {} };

  const caseMatch = path.match(/^\/case\/([^/]+)$/);
  if (caseMatch)
    return { route: routes["/case"], params: { slug: decodeURIComponent(caseMatch[1]) } };

  const userMatch = path.match(/^\/user-article\/([^/]+)$/);
  if (userMatch)
    return { route: routes["/user-article"], params: { id: decodeURIComponent(userMatch[1]) } };

  return { route: routes["/404"], params: {} };
}

/* ------------------------------------------------------------------ *
 * Rendering
 * ------------------------------------------------------------------ */

function showSection(view) {
  $$("[data-route]").forEach((node) => {
    node.hidden = node.dataset.route !== view;
  });
}

function setActiveNav(path) {
  $$(".nav-link, .mobile-nav-link").forEach((link) => {
    const href = link.getAttribute("href") || "";
    const clean = href.startsWith("#") ? hashToPath(href) : href;
    const active = clean === path;
    link.classList.toggle("active", active);
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
}

function sectionMeta(key) {
  return getSections().find((s) => s.id === key) || null;
}

/* ------------------------------------------------------------------ *
 * OAuth callback handler
 * ------------------------------------------------------------------ */

async function handleAuthCallback(mount) {
  if (!mount) return;
  mount.textContent = "";
  
  // Show loading state
  mount.append(
    el("div", { class: "auth-callback" }, [
      el("div", { class: "auth-callback-inner" }, [
        el("div", { class: "auth-callback-spinner", "aria-hidden": "true" }),
        el("h2", { text: "Completing Sign In" }),
        el("p", { text: "Please wait while we verify your account..." }),
      ]),
    ])
  );

  try {
    const { handleOAuthCallback } = await import("./auth.js");
    const user = await handleOAuthCallback();
    
    // Success - redirect to dashboard
    mount.innerHTML = "";
    mount.append(
      el("div", { class: "auth-callback success" }, [
        el("div", { class: "auth-callback-inner" }, [
          el("div", { class: "auth-callback-icon", "aria-hidden": "true", text: "✓" }),
          el("h2", { text: "Welcome Back" }),
          el("p", { text: `Signed in as ${user.email || "Investigator"}` }),
          el("p", { text: "Redirecting to dashboard..." }),
        ]),
      ])
    );
    
    setTimeout(() => {
      window.location.href = "/dashboard";
    }, 1500);
    
  } catch (err) {
    // AUTH_NOT_CONFIGURED is an expected state on deployments without
    // Supabase - the error UI below explains it, so don't spam the console.
    if (err?.message !== "AUTH_NOT_CONFIGURED") {
      console.error("[auth] OAuth callback failed:", err);
    }
    
    // Error state
    mount.innerHTML = "";
    mount.append(
      el("div", { class: "auth-callback error" }, [
        el("div", { class: "auth-callback-inner" }, [
          el("div", { class: "auth-callback-icon", "aria-hidden": "true", text: "✕" }),
          el("h2", { text: "Sign In Failed" }),
          el("p", { text: err.message || "An error occurred during sign in." }),
          el("div", { class: "auth-callback-actions" }, [
            el("a", { class: "btn-primary", href: "/login", text: "Try Again" }),
            el("a", { class: "btn-outline", href: "/", text: "Return Home" }),
          ]),
        ]),
      ])
    );
  }
}

/* ------------------------------------------------------------------ *
 * Case file index (with search + filters)
 * ------------------------------------------------------------------ */

function renderFilteredGrid(hostId, filters) {
  const host = $(hostId);
  if (!host) return;
  const results = renderArticleGrid(host, filters);
  const counter = $("#resultsCount");
  if (counter && hostId === "#articleGrid") {
    counter.textContent = `${results.length} case file${results.length === 1 ? "" : "s"} found`;
  }
}

async function renderArticlesView(query) {
  const grid = $("#articleGrid");
  if (!grid) return;

  const state = {
    query: query.get("q") || "",
    category: query.get("category") || "all",
    status: query.get("status") || "all",
    tag: query.get("tag") || "all",
  };

  syncFilterControls(state);
  renderFilteredGrid("#articleGrid", state);

  if (!grid.dataset.filtersBound) {
    grid.dataset.filtersBound = "1";

    const searchInput = $("#articleSearch");
    if (searchInput) {
      searchInput.addEventListener("input", (e) => {
        state.query = e.target.value;
        renderFilteredGrid("#articleGrid", state);
      });
    }

    $$("[data-filter-group]").forEach((group) => {
      const groupName = group.dataset.filterGroup;
      group.addEventListener("click", (e) => {
        const chip = e.target.closest("[data-filter-value]");
        if (!chip || !group.contains(chip)) return;
        state[groupName] = chip.dataset.filterValue;
        syncFilterControls(state);
        renderFilteredGrid("#articleGrid", state);
      });
    });

    const reset = $("#resetFilters");
    if (reset) {
      reset.addEventListener("click", () => {
        state.query = "";
        state.category = "all";
        state.status = "all";
        state.tag = "all";
        syncFilterControls(state);
        renderFilteredGrid("#articleGrid", state);
      });
    }
  }

  // community files
  const communityHost = $("#communityMount");
  if (communityHost) {
    try {
      await renderCommunityList(communityHost);
    } catch (err) {
      console.warn("[router] community list unavailable:", err.message);
    }
  }
}

function syncFilterControls(state) {
  const searchInput = $("#articleSearch");
  if (searchInput && searchInput.value !== state.query) searchInput.value = state.query;

  $$("[data-filter-group]").forEach((group) => {
    const groupName = group.dataset.filterGroup;
    const current = state[groupName];
    $$("[data-filter-value]", group).forEach((chip) => {
      chip.setAttribute("aria-pressed", chip.dataset.filterValue === current ? "true" : "false");
    });
  });
}

/* ------------------------------------------------------------------ *
 * Navigation
 * ------------------------------------------------------------------ */

export function navigate(path, { replace = false, scroll = true } = {}) {
  const clean = normalise(path);
  if (replace) window.history.replaceState({}, "", clean);
  else window.history.pushState({}, "", clean);
  render(clean, { scroll });
}

export async function render(path, { scroll = true } = {}) {
  const clean = normalise(path);
  // `clean` can carry a query string (e.g. /articles?q=signal) or a hash.
  // Routing must match on the pathname only - the query is read later
  // from window.location.search by the view itself.
  const routePath = clean.split(/[?#]/)[0] || "/";
  currentPath = routePath;

  const { route, params } = matchRoute(routePath);
  const view = route.view;

  showSection(view);
  setActiveNav(routePath);

  // close the mobile menu if it is open
  const mobileMenu = $("#mobileMenu");
  if (mobileMenu && mobileMenu.classList.contains("open")) {
    mobileMenu.classList.remove("open");
    mobileMenu.setAttribute("aria-hidden", "true");
    $("#overlay")?.classList.remove("open");
    document.body.style.overflow = "";
    $("#menuToggle")?.setAttribute("aria-expanded", "false");
  }

  try {
    switch (view) {
      case "/case": {
        applySectionMeta(sectionMeta("articles"));
        const article = await renderCaseFile(params.slug, $("#caseMount"));
        if (article) applyArticleMeta(article);
        else document.title = "Case File Not Found | RKS Mystery World";
        // Horror atmosphere effects
        import("./effects.js").then(({ initFlicker, initTypewriter }) => {
          setTimeout(() => {
            initFlicker();
            initTypewriter();
          }, 100);
        });
        break;
      }
      case "/user-article": {
        applySectionMeta(sectionMeta("articles"));
        if (communityRenderer) await communityRenderer(params.id, $("#communityArticleMount"));
        else document.title = "Community Case | RKS Mystery World";
        break;
      }
      case "/articles": {
        applySectionMeta(sectionMeta("articles"));
        await renderArticlesView(new URLSearchParams(window.location.search));
        break;
      }
      case "/unsolved": {
        applySectionMeta(sectionMeta("unsolved"));
        renderFilteredGrid("#unsolvedGrid", { category: "unsolved" });
        break;
      }
      case "/paranormal": {
        applySectionMeta(sectionMeta("paranormal"));
        renderFilteredGrid("#paranormalGrid", { category: "paranormal" });
        break;
      }
      case "/dark-archives": {
        applySectionMeta(sectionMeta("darkarchives"));
        renderFilteredGrid("#darkarchivesGrid", { category: "darkarchives" });
        break;
      }
      case "/404": {
        document.title = "404 - Page Not Found | RKS Mystery World";
        const nf = $("#notFoundMessage");
        if (nf) nf.textContent = window.location.pathname;
        break;
      }
      case "/dashboard": {
        document.title = "Investigator Dashboard | RKS Mystery World";
        await renderDashboard($("#dashboardMount"));
        break;
      }
      case "/login": {
        document.title = "Investigator Login | RKS Mystery World";
        renderLoginPage($("#loginMount"));
        break;
      }
      case "/auth/callback": {
        document.title = "Completing Sign In | RKS Mystery World";
        await handleAuthCallback($("#authCallbackMount"));
        break;
      }
      default: {
        applySectionMeta(sectionMeta(route.key));
      }
    }
  } catch (err) {
    console.error("[router] render failed:", err);
  }

  if (scroll) window.scrollTo({ top: 0, behavior: "auto" });

  document.dispatchEvent(new CustomEvent("rks:route", { detail: { path: clean, view } }));
}

/* ------------------------------------------------------------------ *
 * Boot
 * ------------------------------------------------------------------ */

export async function initRouter() {
  buildFilterChips();

  // Intercept internal links so navigation stays in the SPA.
  document.addEventListener("click", (e) => {
    const link = e.target.closest("a");
    if (!link) return;

    const href = link.getAttribute("href");
    if (!href) return;
    if (link.target === "_blank" || link.hasAttribute("download")) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;

    // legacy hash links
    if (href.startsWith("#") && href.length > 1) {
      e.preventDefault();
      const anchor = document.getElementById(href.slice(1));
      if (anchor && currentPath && matchRoute(currentPath).route.view === "/case") {
        // in-page anchor inside a case file
        anchor.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }
      navigate(hashToPath(href));
      return;
    }

    // clean internal links
    if (href.startsWith("/") && !href.startsWith("//")) {
      e.preventDefault();
      const url = new URL(href, window.location.origin);
      if (url.origin !== window.location.origin) return;
      navigate(url.pathname + url.search);
    }
  });

  window.addEventListener("popstate", () => {
    render(window.location.pathname, { scroll: false });
  });

  // A legacy hash arriving later (address-bar edit, restored bookmark) is
  // translated to its clean route and stripped from the URL.
  window.addEventListener("hashchange", () => {
    const hash = window.location.hash;
    if (!hash || hash.length < 2) return;
    const path = hashToPath(hash);
    const current = window.location.pathname;
    // Always strip the legacy hash from the URL; only re-render when the
    // mapped path actually differs from the current one.
    window.history.replaceState({}, "", path);
    if (path !== current) {
      render(path, { scroll: false });
    }
  });

  // Initial route: a legacy hash wins (old bookmarks), otherwise the clean path.
  const hash = window.location.hash;
  const initial = hash && hash.length > 1 ? hashToPath(hash) : window.location.pathname;
  await render(initial, { scroll: false });

  // Replace a legacy hash with the clean URL (no extra history entry).
  if (hash && hash.length > 1) {
    window.history.replaceState({}, "", initial);
  }
}

function buildFilterChips() {
  const catHost = $("#filterCategories");
  const statusHost = $("#filterStatuses");
  const tagHost = $("#filterTags");
  if (!catHost || !statusHost || !tagHost) return;

  catHost.textContent = "";
  catHost.append(
    el("button", {
      class: "filter-chip",
      type: "button",
      "data-filter-value": "all",
      "aria-pressed": "true",
      text: "All sections",
    })
  );
  getCategories().forEach((c) => {
    catHost.append(
      el("button", {
        class: "filter-chip",
        type: "button",
        "data-filter-value": c.id,
        "aria-pressed": "false",
        text: c.label,
      })
    );
  });

  statusHost.textContent = "";
  statusHost.append(
    el("button", {
      class: "filter-chip",
      type: "button",
      "data-filter-value": "all",
      "aria-pressed": "true",
      text: "All statuses",
    })
  );
  getStatuses().forEach((s) => {
    statusHost.append(
      el("button", {
        class: "filter-chip",
        type: "button",
        "data-filter-value": s.id,
        "aria-pressed": "false",
        text: s.label,
      })
    );
  });

  tagHost.textContent = "";
  tagHost.append(
    el("button", {
      class: "filter-chip",
      type: "button",
      "data-filter-value": "all",
      "aria-pressed": "true",
      text: "All tags",
    })
  );
  allTags().forEach((t) => {
    tagHost.append(
      el("button", {
        class: "filter-chip",
        type: "button",
        "data-filter-value": t,
        "aria-pressed": "false",
        text: t,
      })
    );
  });
}

export { queryArticles };
