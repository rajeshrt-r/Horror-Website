/**
 * theme.js - light/dark mode toggle.
 *
 * Preference is stored in localStorage. On first visit, the system
 * preference (prefers-color-scheme) is used. The toggle button is
 * wired up in app.js.
 */

import { $, $$, store } from "./utils.js";

const THEME_KEY = "rks_theme_v1";

export function getTheme() {
  const stored = store.get(THEME_KEY, null);
  if (stored === "light" || stored === "dark") return stored;
  // Respect system preference
  if (window.matchMedia?.("(prefers-color-scheme: light)").matches) return "light";
  return "dark";
}

export function applyTheme(theme, { persist = true } = {}) {
  const html = document.documentElement;
  if (theme === "light") {
    html.classList.add("light");
  } else {
    html.classList.remove("light");
  }
  // Only persist an explicit choice - writing the resolved system
  // preference here would make the stored key non-null forever and
  // disable the prefers-color-scheme listener below.
  if (persist) store.set(THEME_KEY, theme);
  updateToggleUI(theme);

  // Update theme-color meta tag
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", theme === "light" ? "#f5f0e8" : "#06060a");
  }
}

export function toggleTheme() {
  const current = getTheme();
  applyTheme(current === "dark" ? "light" : "dark");
}

function updateToggleUI(theme) {
  const btns = $$("#themeToggle, [data-theme-toggle]");
  btns.forEach((btn) => {
    btn.setAttribute("aria-pressed", theme === "light" ? "true" : "false");
    btn.setAttribute("title", theme === "light" ? "Switch to dark mode" : "Switch to light mode");
    const icon = btn.querySelector(".theme-icon");
    if (icon) icon.textContent = theme === "light" ? "☾" : "☀";
  });
}

export function initTheme() {
  // Apply the resolved theme without writing it to storage, so a visitor
  // who never picked a theme keeps following the OS preference.
  applyTheme(getTheme(), { persist: false });

  const btns = $$("#themeToggle, [data-theme-toggle]");
  btns.forEach((btn) => {
    btn.addEventListener("click", () => {
      toggleTheme();
    });
  });

  // React to OS-level change (only if no manual preference)
  const mq = window.matchMedia?.("(prefers-color-scheme: light)");
  mq?.addEventListener?.("change", (e) => {
    if (store.get(THEME_KEY, null) === null) {
      applyTheme(e.matches ? "light" : "dark");
    }
  });
}