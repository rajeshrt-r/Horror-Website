/**
 * app.js - bootstrap. Wires the modules together once the DOM is ready.
 */

import { $, $$, el, throttle, store } from "./utils.js";
import {
  loadIndex,
  getArticles,
  getSections,
  initSearchBox,
  renderArticleCard,
} from "./articles.js";
import { initRouter, registerCommunityRenderer } from "./router.js";
import { initChatbot } from "./chatbot.js";
import { initAuth, initAuthUI } from "./auth.js";
import { initSubmissionForm, renderCommunityArticle } from "./submissions.js";
import { initEffects, initVisibilityPause } from "./effects.js";
import { initTheme } from "./theme.js";
// Dashboard is initialized via router when /dashboard route is hit
import "./dashboard.js";

/* ------------------------------------------------------------------ *
 * Header / navigation chrome
 * ------------------------------------------------------------------ */

function initMobileMenu() {
  const toggle = $("#menuToggle");
  const menu = $("#mobileMenu");
  const overlay = $("#overlay");
  const close = $("#menuClose");
  if (!toggle || !menu) return;

  const setOpen = (open) => {
    menu.classList.toggle("open", open);
    overlay?.classList.toggle("open", open);
    document.body.style.overflow = open ? "hidden" : "";
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
    close?.focus();
  };

  toggle.addEventListener("click", () => setOpen(!menu.classList.contains("open")));
  close?.addEventListener("click", () => setOpen(false));
  overlay?.addEventListener("click", () => setOpen(false));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && menu.classList.contains("open")) setOpen(false);
  });
}

/* ------------------------------------------------------------------ *
 * Reading progress + back to top
 * ------------------------------------------------------------------ */

function initScrollChrome() {
  const bar = $("#readingProgress");
  const top = $("#backToTop");

  const onScroll = throttle(() => {
    const doc = document.documentElement;
    const max = doc.scrollHeight - doc.clientHeight;
    const pct = max > 0 ? (doc.scrollTop / max) * 100 : 0;
    if (bar) bar.style.width = `${Math.min(100, Math.max(0, pct))}%`;
    if (top) top.classList.toggle("visible", doc.scrollTop > 600);
  }, 60);

  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  top?.addEventListener("click", () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
}

/* ------------------------------------------------------------------ *
 * Real statistics
 * ------------------------------------------------------------------ */

function renderStats() {
  const articles = getArticles();
  const sections = getSections();
  const unresolved = articles.filter((a) => a.status === "unsolved").length;

  const set = (id, value) => {
    const node = document.getElementById(id);
    if (node) node.textContent = value;
  };

  // The three content sections advertised in the archive terminal.
  const contentSections = ["unsolved", "paranormal", "darkarchives"].filter((id) =>
    sections.some((s) => s.id === id)
  );

  set("statSections", String(contentSections.length));
  set("statCases", String(articles.length));
  set("statUnresolved", String(unresolved));
  set("statCasesLabel", "Case files");
}

/* ------------------------------------------------------------------ *
 * Homepage: the three most recently filed cases
 * ------------------------------------------------------------------ */

function renderHomeGrid() {
  const host = $("#homeGrid");
  if (!host) return;

  // Newest file first. `date` is the date of the event, not the date it was
  // filed, so the case number is the reliable "most recently added" order.
  const latest = getArticles()
    .slice()
    .sort((a, b) => Number(b.caseNumber || 0) - Number(a.caseNumber || 0))
    .slice(0, 3);

  if (!latest.length) return;

  const grid = el("div", { class: "article-grid" });
  latest.forEach((article) => grid.append(renderArticleCard(article)));

  host.textContent = "";
  host.append(grid);
}

/* ------------------------------------------------------------------ *
 * Footer year
 * ------------------------------------------------------------------ */

function renderYear() {
  $$("[data-year]").forEach((node) => {
    node.textContent = String(new Date().getFullYear());
  });
}

/* ------------------------------------------------------------------ *
 * Content warning (dismissible)
 * ------------------------------------------------------------------ */

function initContentWarning() {
  const box = $("#homeContentWarning");
  const dismiss = $("#dismissContentWarning");
  if (!box || !dismiss) return;

  if (store.get("rks_content_warning_seen_v1", false)) {
    box.hidden = true;
    return;
  }

  dismiss.addEventListener("click", () => {
    box.hidden = true;
    store.set("rks_content_warning_seen_v1", true);
  });
}

/* ------------------------------------------------------------------ *
 * Service worker
 * ------------------------------------------------------------------ */

function initServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  if (window.location.protocol === "file:") return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((err) => {
      console.warn("[sw] registration skipped:", err.message);
    });
  });
}

/* ------------------------------------------------------------------ *
 * Boot
 * ------------------------------------------------------------------ */

async function boot() {
  try {
    await loadIndex();
  } catch (err) {
    console.error("[app] could not load the case-file index:", err);
    const grid = $("#articleGrid");
    if (grid) {
      grid.textContent = "";
      grid.append(
        el("div", { class: "empty-state" }, [
          el("div", { class: "empty-title", text: "Archive Unavailable" }),
          el("p", {
            class: "empty-text",
            text: "The case-file index could not be loaded. Check your connection and refresh.",
          }),
        ])
      );
    }
  }

  renderStats();
  renderHomeGrid();
  renderYear();

  initMobileMenu();
  initScrollChrome();
  initContentWarning();
  initEffects();
  initVisibilityPause();
  initSearchBox();
  initAuthUI();
  initSubmissionForm();
  initTheme();

  registerCommunityRenderer(renderCommunityArticle);

  await initAuth();
  initChatbot();

  await initRouter();

  initServiceWorker();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}
