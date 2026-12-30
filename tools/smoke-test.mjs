// Headless smoke test: boots the site's JS modules against index.html using jsdom,
// with the local dev server (tools/serve.mjs) providing pages + /api/chat.
// Run: node tools/smoke-test.mjs   (server must be running on 127.0.0.1:4173)

import { readFile } from "node:fs/promises";
import { JSDOM, VirtualConsole } from "jsdom";

const BASE = process.env.BASE_URL || "http://127.0.0.1:4173";
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");

const consoleErrors = [];
const vc = new VirtualConsole();
vc.on("jsdomError", (e) => consoleErrors.push(String(e)));
vc.on("error", (...a) => consoleErrors.push(a.join(" ")));
vc.on("warn", () => {});
vc.on("log", () => {});

const dom = new JSDOM(html, {
  url: `${BASE}/`,
  runScripts: "outside-only",
  pretendToBeVisual: true,
  virtualConsole: vc,
});
const { window } = dom;

// --- polyfills jsdom lacks --------------------------------------------------
window.matchMedia = (q) => ({
  matches: false, media: q, onchange: null,
  addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  dispatchEvent: () => false,
});
window.Element.prototype.scrollIntoView = function () {};
window.HTMLElement.prototype.setPointerCapture = () => {};
window.HTMLElement.prototype.releasePointerCapture = () => {};
Object.defineProperty(window.navigator, "clipboard", {
  value: { writeText: async () => {} }, configurable: true,
});

// resolve relative URLs against the dev server, delegate everything to Node fetch.
// Installed on BOTH jsdom and Node globals, because the app modules are imported as
// Node modules while DOM code calls jsdom's window.fetch.
const nodeFetch = globalThis.fetch;
const resolvedFetch = (input, init) => {
  const raw = typeof input === "string" ? input : (input && input.url) || String(input);
  // Resolve exactly like a browser: relative to the current document URL.
  // This catches deep-link bugs such as fetching data/... from /case/<slug>.
  return nodeFetch(new URL(raw, window.location.href), init);
};
window.fetch = resolvedFetch;
Object.defineProperty(globalThis, "fetch", { value: resolvedFetch, writable: true, configurable: true });

// expose browser globals so ES modules can be imported as Node modules
for (const key of ["window", "document", "location", "history",
  "localStorage", "sessionStorage", "CustomEvent", "Event", "MouseEvent",
  "KeyboardEvent", "Node", "HTMLElement", "Element", "getComputedStyle"]) {
  try { globalThis[key] = window[key] ?? window; } catch { /* read-only */ }
}
// navigator must be the jsdom one (Node's has onLine === false and no userAgent)
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator, writable: true, configurable: true,
});
if (window.navigator.onLine !== true) {
  Object.defineProperty(window.navigator, "onLine", { value: true, configurable: true });
}
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 16);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);

// --- boot the app -----------------------------------------------------------
try {
  await import(new URL("../js/app.js", import.meta.url).href);
} catch (e) {
  consoleErrors.push("app import failed: " + e);
}
window.document.dispatchEvent(new window.Event("DOMContentLoaded", { bubbles: true }));
await new Promise((r) => setTimeout(r, 900));

const doc = window.document;
const results = [];
const check = (name, cond, extra = "") => results.push({ name, ok: !!cond, extra });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const click = (el) => el?.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
const submit = (el) => el?.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
const go = async (path, ms = 700) => {
  window.history.pushState({}, "", path);
  window.dispatchEvent(new window.PopStateEvent("popstate"));
  await wait(ms);
};
const visible = (view) => {
  const node = doc.querySelector(`[data-route="${view}"]`);
  return !!node && !node.hidden;
};

// --- routing ----------------------------------------------------------------
check("boots on home route", visible("/"), doc.title);
check("home title", doc.title.includes("Home"), doc.title);
check("3 stat tiles present", doc.querySelectorAll("#statSections, #statCases, #statUnresolved").length === 3);
check("stats are real (6 case files)", doc.querySelector("#statCases")?.textContent.trim() === "6",
  doc.querySelector("#statCases")?.textContent.trim());
check("navigation uses clean URLs",
  [...doc.querySelectorAll(".nav-link")].every((a) => (a.getAttribute("href") || "").startsWith("/")));

await go("/articles");
check("/articles route visible", visible("/articles"));
const cardCount = doc.querySelectorAll("#articleGrid .article-card").length;
check("/articles renders 6 cards", cardCount === 6, String(cardCount));
check("/articles title + meta", doc.title.includes("Case Files"), doc.title);

await go("/articles?q=signal");
check("deep link fills search box", doc.querySelector("#articleSearch")?.value === "signal",
  String(doc.querySelector("#articleSearch")?.value));
const sigCount = doc.querySelectorAll("#articleGrid .article-card").length;
check("deep link filters the grid", sigCount >= 1 && sigCount < 6, String(sigCount));

const statusChips = doc.querySelectorAll("#filterStatuses [data-filter-value]");
check("category/status/tag filter chips rendered",
  statusChips.length >= 2 &&
  doc.querySelectorAll("#filterCategories [data-filter-value]").length >= 2 &&
  doc.querySelectorAll("#filterTags [data-filter-value]").length >= 2,
  `status ${statusChips.length}`);
const debunkedChip = doc.querySelector('#filterStatuses [data-filter-value="debunked"]');
if (debunkedChip) {
  await go("/articles");
  click(debunkedChip);
  await wait(400);
  const debunked = doc.querySelectorAll("#articleGrid .article-card").length;
  check("status filter narrows results", debunked >= 1 && debunked < 6, String(debunked));
  click(doc.querySelector("#resetFilters"));
  await wait(400);
  check("reset filters restores 6 cards", doc.querySelectorAll("#articleGrid .article-card").length === 6);
} else {
  check("status filter chips rendered", false);
}

await go("/case/blackwood-house", 1000);
check("case route visible", visible("/case"));
const prose = doc.querySelector("#caseMount .case-body")?.textContent || "";
check("article body lazily loaded", prose.length > 500, String(prose.length));
check("table of contents built", doc.querySelectorAll("#caseMount .case-toc a").length >= 2,
  String(doc.querySelectorAll("#caseMount .case-toc a").length));
check("prev/next pager present", !!doc.querySelector("#caseMount .case-pager"));
check("share + copy-link controls present",
  doc.querySelectorAll("#caseMount .case-share .share-btn").length >= 2 &&
  /copy link/i.test(doc.querySelector("#caseMount")?.textContent || ""));
check("tag chips rendered", doc.querySelectorAll("#caseMount .case-tags .tag, #caseMount .case-tags a, #caseMount .case-tags button").length >= 2);
check("related cases block present", !!doc.querySelector("#caseMount .case-related"));
check("case infobox rendered", !!doc.querySelector("#caseMount .case-infobox .infobox-list"));
check("meta description updated", (doc.querySelector('meta[name="description"]')?.content || "").length > 20);
check("og:title updated", (doc.querySelector('meta[property="og:title"]')?.content || "").length > 3);
check("Article JSON-LD injected", !!doc.querySelector('script[data-rks="article-schema"], script[type="application/ld+json"]'));
check("case status badge shown", /unsolved|debunked|open|disputed/i.test(doc.querySelector("#caseMount")?.textContent || ""));
check("no '← ←' typo", !doc.querySelector("#caseMount")?.textContent.includes("← ←"));

window.history.pushState({}, "", "/#article-photograph");
window.location.hash = "#article-photograph";
// jsdom cannot perform a real navigation, so record replaceState calls instead
const replaceCalls = [];
const realReplace = window.history.replaceState.bind(window.history);
window.history.replaceState = (...args) => { replaceCalls.push(args[2]); return realReplace(...args); };
window.dispatchEvent(new window.PopStateEvent("popstate"));
window.dispatchEvent(new window.Event("hashchange"));
await wait(1000);
check("legacy #article-photograph maps to the right case",
  (doc.querySelector("#caseMount")?.textContent || "").includes("Photograph"),
  (doc.querySelector("#caseMount")?.textContent || "").slice(0, 60));
check("legacy hash rewritten to a clean URL via replaceState",
  replaceCalls.some((u) => typeof u === "string" && !u.includes("#") && u.includes("photograph")),
  JSON.stringify(replaceCalls));
window.history.replaceState = realReplace;

await go("/no-such-page");
check("unknown URL shows 404 view", visible("/404"));
check("404 title", doc.title.includes("Page Not Found"), doc.title);
check("404 echoes requested path", doc.querySelector("#notFoundMessage")?.textContent === "/no-such-page");

await go("/about");
check("/about route visible", visible("/about"));
await go("/unsolved");
check("/unsolved route visible + grid filled", visible("/unsolved") && doc.querySelectorAll("#unsolvedGrid .article-card").length >= 1);
await go("/paranormal");
check("/paranormal route visible + grid filled", visible("/paranormal") && doc.querySelectorAll("#paranormalGrid .article-card").length >= 1);
await go("/dark-archives");
check("/dark-archives route visible + grid filled", visible("/dark-archives") && doc.querySelectorAll("#darkarchivesGrid .article-card").length >= 1);

// --- chat (mock streaming endpoint) ------------------------------------------
await go("/");
click(doc.querySelector("#chatFab"));
await wait(300);
check("chat window opens", !doc.querySelector("#chatWindow")?.hidden);
check("chat modes rendered", doc.querySelectorAll("#chatModes button").length >= 4,
  String(doc.querySelectorAll("#chatModes button").length));
check("suggested chips rendered", doc.querySelectorAll("#chatChips button").length >= 2);

const input = doc.querySelector("#chatInput");
input.value = "who is the tall figure in the corridor?";
submit(doc.querySelector("#chatForm"));
await wait(2000);
const chatText = doc.querySelector("#chatMessages")?.textContent || "";
check("streaming reply rendered", chatText.length > 60, String(chatText.length));
check("no fake API-key warning", !/no ai key|add your api key/i.test(chatText));
const storedHistory = window.localStorage.getItem("rks_chat_history_v1") || "";
check("history persisted as JSON turns",
  /tall figure/.test(storedHistory) && /"role":"assistant"|"role": "assistant"/.test(storedHistory),
  storedHistory.slice(0, 80));

const failedFetch = window.fetch;
window.fetch = () => Promise.reject(new Error("network down"));
Object.defineProperty(globalThis, "fetch", { value: window.fetch, writable: true, configurable: true });
input.value = "second question that will fail";
submit(doc.querySelector("#chatForm"));
await wait(2000);
const afterFail = doc.querySelector("#chatMessages")?.textContent || "";
check("failure shows a coded error block", !!doc.querySelector("#chatMessages .chat-msg-error"),
  afterFail.slice(-110));
check("failure carries a real error type label", /network error|offline|rate limit|server error/i.test(afterFail),
  afterFail.slice(-110));
check("retry affordance offered", !!doc.querySelector("#chatMessages .chat-retry-btn"));
const histAfterFail = window.localStorage.getItem("rks_chat_history_v1") || "";
check("history rolled back on failure", !histAfterFail.includes("second question that will fail"));
window.fetch = failedFetch;
Object.defineProperty(globalThis, "fetch", { value: failedFetch, writable: true, configurable: true });

// retry should actually re-send once the network is back
doc.querySelector("#chatMessages .chat-retry-btn")?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
await wait(2000);
check("retry re-sends and succeeds", !doc.querySelector("#chatMessages .chat-msg-error"),
  (doc.querySelector("#chatMessages")?.textContent || "").slice(-90));

click(doc.querySelector("#chatClear"));
await wait(500);
// clearing intentionally re-announces the active mode, so only the greeting remains
const remainingMsgs = doc.querySelectorAll("#chatMessages .chat-msg").length;
check("clear chat drops the conversation, keeps only the mode greeting",
  remainingMsgs === 1 && !(doc.querySelector("#chatMessages")?.textContent || "").includes("tall figure"),
  String(remainingMsgs));
check("clear chat wipes storage", !(window.localStorage.getItem("rks_chat_history_v1") || "").includes("tall figure"));

// --- auth (unconfigured = explicit message, never fake success) --------------
const authTrigger = doc.querySelector("[data-auth-signin]");
check("auth trigger button wired", !!authTrigger);
click(authTrigger);
await wait(400);
const authModal = doc.querySelector("#authModal");
check("auth modal opens", authModal && !authModal.hidden);
check("auth modal pre-warns accounts are disabled",
  /not enabled|not configured/i.test(doc.querySelector("#authMessage")?.textContent || ""),
  (doc.querySelector("#authMessage")?.textContent || "").slice(0, 90));
doc.querySelector("#authEmail").value = "tester@example.com";
doc.querySelector("#authPassword").value = "secret123";
submit(doc.querySelector("#authForm"));
await wait(1200);
const authMsg = doc.querySelector("#authMessage")?.textContent || "";
check("submitting auth says nothing was submitted",
  /not enabled|not configured|nothing was submitted/i.test(authMsg), authMsg.slice(0, 110));
check("auth did not fake a session", !/welcome back|signed in as|check your email/i.test(authMsg), authMsg.slice(0, 110));
check("auth submit button not left disabled", doc.querySelector("#authSubmitBtn")?.disabled === false);
click(doc.querySelector("#authCloseBtn"));
await wait(300);
check("auth modal closes", doc.querySelector("#authModal")?.hidden === true);

// --- community submissions ----------------------------------------------------
await go("/articles");
click(doc.querySelector("[data-submit-open]"));
await wait(400);
check("submit modal opens", !doc.querySelector("#submitModal")?.hidden);
doc.querySelector("#submitTitle").value = "Smoke test submission";
doc.querySelector("#submitCategory").value = "unsolved";
doc.querySelector("#submitContent").value = "A test submission body long enough to be plausible.";
submit(doc.querySelector("#submitForm"));
await wait(1200);
const subMsg = doc.querySelector("#submitMessage")?.textContent || "";
check("unconfigured DB stores a clearly-labelled local draft",
  /local draft|not configured|pending review|unavailable/i.test(subMsg), subMsg.slice(0, 110));

// --- header search suggestions ---------------------------------------------------
await go("/");
const headerSearch = doc.querySelector("#headerSearchInput");
if (headerSearch) {
  headerSearch.value = "photograph";
  headerSearch.dispatchEvent(new window.Event("input", { bubbles: true }));
  await wait(700);
  const items = doc.querySelectorAll(".suggestion-item");
  check("header search shows suggestions", items.length >= 1, String(items.length));
} else {
  check("header search box exists", false, "no header search input found");
}

// --- mobile menu ------------------------------------------------------------------
await go("/");
click(doc.querySelector("#menuToggle"));
await wait(300);
check("mobile menu opens", doc.querySelector("#mobileMenu")?.classList.contains("open"));
check("mobile menu sets aria-expanded",
  doc.querySelector("#menuToggle")?.getAttribute("aria-expanded") === "true");
click(doc.querySelector("#menuClose"));
await wait(300);
check("mobile menu closes", !doc.querySelector("#mobileMenu")?.classList.contains("open"));

// --- reduce-effects toggle ---------------------------------------------------------
const fxBtn = doc.querySelector("#reduceEffectsBtn");
check("reduce-effects toggle rendered", !!fxBtn);
click(fxBtn);
await wait(400);
const rootEl = doc.documentElement;
check("reduce-effects class toggles on <html>",
  rootEl.classList.contains("reduce-effects"), rootEl.className);
check("reduce-effects preference persisted",
  window.localStorage.getItem("rks_reduce_effects_v1") !== null,
  String(window.localStorage.getItem("rks_reduce_effects_v1")));
click(fxBtn);
await wait(400);
check("reduce-effects toggles back off", !rootEl.classList.contains("reduce-effects"), rootEl.className);

// --- accessibility / SEO scaffolding ------------------------------------------------
check("skip link present", !!doc.querySelector('.skip-link, a[href="#main"]'));
check("chat panel is a labelled dialog",
  doc.querySelector("#chatWindow")?.getAttribute("role") === "dialog" &&
  !!doc.querySelector("#chatWindow")?.getAttribute("aria-label"));
check("chat transcript is a live region",
  doc.querySelector("#chatMessages")?.getAttribute("aria-live") === "polite");
check("images carry alt attributes", [...doc.querySelectorAll("img")].every((i) => i.hasAttribute("alt")));
check("canonical link present", !!doc.querySelector('link[rel="canonical"]'));
check("og:title + twitter tags present",
  !!doc.querySelector('meta[property="og:title"]') && !!doc.querySelector('meta[name="twitter:card"]'));
check("favicon + web manifest linked",
  !!doc.querySelector('link[rel="icon"]') && !!doc.querySelector('link[rel="manifest"]'));

// --- hygiene ------------------------------------------------------------------
const outer = doc.documentElement.outerHTML;
check("no phone numbers in DOM", !/\+91[\s-]?9\d{9}|\b9\d{9}\b/.test(outer));
check("no API key material in DOM", !/sk-ant|anthropic_key/i.test(outer));
check("no localStorage API-key writes in shipped JS",
  !/rks_anthropic_key/.test(await readFile(new URL("../js/chatbot.js", import.meta.url), "utf8")));
check("no direct Anthropic calls from the browser",
  !/api\.anthropic\.com/.test(await readFile(new URL("../js/chatbot.js", import.meta.url), "utf8")));

// --- report -------------------------------------------------------------------
let pass = 0, fail = 0;
for (const r of results) {
  if (r.ok) pass++; else fail++;
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.extra ? `  [${r.extra}]` : ""}`);
}
const real = consoleErrors.filter((e) => !/Could not parse CSS|Not implemented/.test(e));
console.log(`\n${pass} passed, ${fail} failed, ${real.length} console errors`);
if (real.length) console.log(real.slice(0, 8).join("\n"));
process.exit(fail || real.length ? 1 : 0);
