/**
 * submissions.js - community case submissions.
 *
 * Two storage paths:
 *  1. Supabase `submissions` table (status: pending | approved | rejected).
 *     Public visitors only ever see APPROVED submissions. A submission you
 *     made is visible to you with its status badge.
 *  2. If Supabase is not configured (or you are not signed in) the draft is
 *     stored in this browser only and is clearly labelled "Local draft" -
 *     it is never presented as part of the public archive.
 */

import { $, $$, el, mdToHtml, store, formatDate, readingTime } from "./utils.js";
import { SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_CONFIGURED, LOCAL_SUBMISSIONS_KEY } from "./config.js";
import { currentUser, SESSION_KEY } from "./auth.js";

const state = {
  approved: [],
  mine: [],
  loaded: false,
};

/* ------------------------------------------------------------------ *
 * Supabase REST helpers
 * ------------------------------------------------------------------ */

async function rest(path, { method = "GET", body = null, token = null, query = null } = {}) {
  const url = new URL(`${SUPABASE_URL}/rest/v1/${path}`);
  if (query) Object.entries(query).forEach(([k, v]) => url.searchParams.set(k, v));

  const headers = {
    apikey: SUPABASE_ANON_KEY,
    "content-type": "application/json",
    prefer: "return=representation",
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(url.toString(), {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  if (!res.ok) {
    let detail = `Request failed (${res.status}).`;
    try {
      const data = await res.json();
      detail = data?.message || data?.hint || detail;
    } catch {
      /* keep default */
    }
    const err = new Error(detail);
    err.status = res.status;
    throw err;
  }

  if (res.status === 204) return null;
  return res.json();
}

/* ------------------------------------------------------------------ *
 * Local drafts
 * ------------------------------------------------------------------ */

function localDrafts() {
  const list = store.get(LOCAL_SUBMISSIONS_KEY, []);
  return Array.isArray(list) ? list : [];
}

function saveLocalDraft(draft) {
  const list = localDrafts();
  list.unshift(draft);
  store.set(LOCAL_SUBMISSIONS_KEY, list.slice(0, 50));
}

/* ------------------------------------------------------------------ *
 * Public API
 * ------------------------------------------------------------------ */

export async function loadSubmissions() {
  if (!SUPABASE_CONFIGURED) {
    state.approved = [];
    state.mine = localDrafts();
    state.loaded = true;
    return state;
  }

  const token = (await getAccessToken()) || null;

  try {
    const approved = await rest("submissions", {
      query: { status: "eq.approved", select: "*", order: "created_at.desc" },
    });
    state.approved = Array.isArray(approved) ? approved : [];
  } catch {
    state.approved = [];
  }

  // Local drafts belong to this browser, not to an account - merge them in
  // either way so a signed-in author still sees drafts made before sign-in.
  const drafts = localDrafts();
  const user = currentUser();
  if (user && token) {
    try {
      const mine = await rest("submissions", {
        query: { author_id: `eq.${user.id}`, select: "*", order: "created_at.desc" },
        token,
      });
      state.mine = [...(Array.isArray(mine) ? mine : []), ...drafts];
    } catch {
      state.mine = drafts;
    }
  } else {
    state.mine = drafts;
  }

  state.loaded = true;
  return state;
}

async function getAccessToken() {
  const session = store.get(SESSION_KEY, null);
  return session?.access_token || null;
}

/**
 * Submit a case file.
 * @returns {{id:string, status:string, storage:"supabase"|"local"}}
 */
export async function submitCase({ title, category, content, author }) {
  const cleanTitle = String(title || "").trim().slice(0, 160);
  const cleanContent = String(content || "").trim().slice(0, 20000);
  const cleanAuthor = String(author || "").trim().slice(0, 80);
  const cleanCategory = ["unsolved", "paranormal", "darkarchives"].includes(category)
    ? category
    : "unsolved";

  if (!cleanTitle || !cleanContent) {
    const err = new Error("A title and a case description are required.");
    err.code = "validation";
    throw err;
  }

  const user = currentUser();
  const token = await getAccessToken();

  if (SUPABASE_CONFIGURED && user && token) {
    const row = await rest("submissions", {
      method: "POST",
      token,
      body: {
        title: cleanTitle,
        category: cleanCategory,
        content: cleanContent,
        author_name: cleanAuthor || null,
        author_id: user.id,
        author_email: user.email || null,
        status: "pending",
      },
    });
    const created = Array.isArray(row) ? row[0] : row;
    await loadSubmissions();
    return { id: created?.id, status: "pending", storage: "supabase" };
  }

  // Local draft fallback - clearly labelled, never published.
  const id = `local-${Date.now().toString(36)}`;
  saveLocalDraft({
    id,
    title: cleanTitle,
    category: cleanCategory,
    content: cleanContent,
    author_name: cleanAuthor || null,
    author_email: null,
    status: "local-draft",
    created_at: new Date().toISOString(),
  });
  await loadSubmissions();
  return { id, status: "local-draft", storage: "local" };
}

export function getApproved() {
  return state.approved || [];
}

export function getMine() {
  return state.mine || [];
}

export function findSubmission(id) {
  return (
    getApproved().find((s) => s.id === id) ||
    getMine().find((s) => s.id === id) ||
    null
  );
}

/* ------------------------------------------------------------------ *
 * Rendering
 * ------------------------------------------------------------------ */

/** Upsert a <meta> tag (name= or property=) so SPA navigation stays fresh. */
function upsertMeta(attr, key, content) {
  if (!content) return;
  let tag = document.querySelector(`meta[${attr}="${key}"]`);
  if (!tag) {
    tag = document.createElement("meta");
    tag.setAttribute(attr, key);
    document.head.append(tag);
  }
  tag.setAttribute("content", content);
}

/** Rough plain-text version of markdown for meta descriptions. */
function plainText(markdown) {
  return String(markdown || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*_`|[\]()!~-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}

function applyCommunityMeta(submission) {
  const title = `${submission.title} | Community Case File | RKS Mystery World`;
  const desc = plainText(submission.content) || "A community-submitted case file.";
  document.title = title;
  upsertMeta("name", "description", desc);
  upsertMeta("property", "og:title", title);
  upsertMeta("property", "og:description", desc);
  upsertMeta("property", "og:type", "article");
  upsertMeta("property", "article:published_time", submission.created_at || "");
  upsertMeta("property", "article:section", submission.category || "unsolved");
  upsertMeta("name", "twitter:title", title);
  upsertMeta("name", "twitter:description", desc);
  const canonical = document.querySelector('link[rel="canonical"]');
  if (canonical) canonical.href = `${window.location.origin}/user-article/${submission.id}`;
}

function statusBadge(status) {
  if (status === "approved") return el("span", { class: "badge badge-community", text: "Community" });
  if (status === "rejected") return el("span", { class: "badge badge-debunked", text: "Rejected" });
  if (status === "local-draft") return el("span", { class: "badge badge-draft", text: "Local draft" });
  return el("span", { class: "badge badge-pending", text: "Pending review" });
}

export function renderSubmissionCard(submission, { showStatus = false } = {}) {
  return el("article", { class: "submission-card" }, [
    el("div", { class: "submission-meta" }, [
      el("span", { text: submission.category || "unsolved" }),
      el("span", { text: formatDate(submission.created_at) }),
      ...(showStatus ? [statusBadge(submission.status)] : []),
    ]),
    el("h3", { text: submission.title }),
    el("p", {
      class: "submission-body",
      text: String(submission.content || "").slice(0, 240),
    }),
  ]);
}

/** Render a single community case file (route: /user-article/:id). */
export async function renderCommunityArticle(id, mount) {
  if (!mount) return;
  mount.textContent = "";

  const header = el("header", { class: "case-header" }, [
    el("nav", { class: "case-breadcrumb", "aria-label": "Breadcrumb" }, [
      el("a", { href: "/", text: "Archive" }),
      el("span", { class: "sep", text: "/" }),
      el("a", { href: "/articles", text: "Case Files" }),
      el("span", { class: "sep", text: "/" }),
      el("span", { text: "Community submission" }),
    ]),
  ]);

  const notFound = () => {
    document.title = "Submission Not Found | RKS Mystery World";
    mount.textContent = "";
    mount.append(
      el("div", { class: "empty-state" }, [
        el("div", { class: "empty-title", text: "Submission Not Found" }),
        el("p", {
          class: "empty-text",
          text: "This community submission is not available. It may still be awaiting review.",
        }),
      ])
    );
  };

  let submission = findSubmission(id);
  if (!submission) {
    await loadSubmissions();
    submission = findSubmission(id);
  }
  // Moderators (and authors) can read rows that are not public - fetch
  // the single submission directly; RLS decides whether it is visible.
  if (!submission && SUPABASE_CONFIGURED) {
    const token = await getAccessToken();
    if (token) {
      try {
        const rows = await rest("submissions", {
          query: { id: `eq.${id}`, select: "*" },
          token,
        });
        submission = Array.isArray(rows) ? rows[0] : null;
      } catch {
        /* not visible to this user */
      }
    }
  }
  if (!submission) {
    header.append(el("h1", { class: "case-title", text: "Submission Not Found" }));
    mount.append(header);
    notFound();
    return;
  }

  applyCommunityMeta(submission);

  header.append(
    el("div", { class: "case-meta-row" }, [
      statusBadge(submission.status),
      el("span", { class: "case-number", text: `COMMUNITY CASE` }),
    ]),
    el("h1", { class: "case-title", text: submission.title }),
    el("div", { class: "case-byline" }, [
      el("span", { text: `Filed ${formatDate(submission.created_at)}` }),
      el("span", { text: submission.author_name ? `By ${submission.author_name}` : "By an anonymous investigator" }),
      el("span", { text: `${readingTime(submission.content)} min read` }),
    ])
  );

  const body = el("div", { class: "case-body prose-body" });
  body.innerHTML = mdToHtml(submission.content || "");

  const layout = el("div", { class: "case-layout" }, [
    el("aside", { class: "case-infobox" }, [
      el("h2", { class: "infobox-title", text: "Submission Data" }),
      el("dl", { class: "infobox-list" }, [
        el("dt", { text: "Status" }),
        el("dd", { text: submission.status }),
        el("dt", { text: "Section" }),
        el("dd", { text: submission.category || "unsolved" }),
        el("dt", { text: "Filed" }),
        el("dd", { text: formatDate(submission.created_at) }),
      ]),
    ]),
    body,
  ]);

  mount.append(header, layout);

  if (submission.status === "pending" || submission.status === "local-draft") {
    mount.append(
      el("div", { class: "content-warning", role: "note" }, [
        el("span", { text: "!", "aria-hidden": "true" }),
        el("p", {
          style: "margin:0",
          text:
            submission.status === "local-draft"
              ? "Local draft - this submission is stored in this browser only and is not published to the archive."
              : "Pending review - this submission is not published yet and is visible only to its author and the archive moderators.",
        }),
      ])
    );
  }
}

/* ------------------------------------------------------------------ *
 * Submit form
 * ------------------------------------------------------------------ */

export function initSubmissionForm() {
  const modal = $("#submitModal");
  if (!modal) return;

  const form = $("#submitForm");
  const message = $("#submitMessage");
  const titleInput = $("#submitTitle");
  const categorySelect = $("#submitCategory");
  const authorInput = $("#submitAuthor");
  const contentInput = $("#submitContent");
  const closeBtn = $("#submitCloseBtn");
  const panel = modal.querySelector(".modal-panel");

  const open = () => {
    modal.hidden = false;
    document.body.style.overflow = "hidden";
    const user = currentUser();
    if (user && authorInput) authorInput.value = user.email || "";
    setTimeout(() => titleInput?.focus(), 60);
  };

  const close = () => {
    modal.hidden = true;
    document.body.style.overflow = "";
  };

  $$("[data-submit-open]").forEach((btn) => btn.addEventListener("click", open));
  closeBtn?.addEventListener("click", close);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) close();
  });

  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    message.hidden = true;

    const submitBtn = form.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;

    try {
      const result = await submitCase({
        title: titleInput.value,
        category: categorySelect.value,
        content: contentInput.value,
        author: authorInput.value,
      });

      if (result.storage === "supabase") {
        message.className = "form-message success";
        message.textContent =
          "Submitted. Your case file is pending review and will appear in the archive once a moderator approves it.";
      } else {
        message.className = "form-message info";
        message.textContent =
          "Saved as a LOCAL DRAFT on this device only. It is not published to the archive - configure Supabase to enable moderated publishing.";
      }
      message.hidden = false;
      form.reset();
    } catch (err) {
      message.className = "form-message error";
      message.textContent = err.message || "The submission could not be saved.";
      message.hidden = false;
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  // focus trap
  panel?.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const focusables = $$(
      'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])',
      panel
    ).filter((node) => node.offsetParent !== null);
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });
}

/** Render the community section on the articles page. */
export async function renderCommunityList(mount) {
  if (!mount) return;
  await loadSubmissions();
  mount.textContent = "";

  const approved = getApproved();
  const mine = getMine();

  mount.append(
    el("div", { class: "section-eyebrow", text: "Community submissions" }),
    el("h2", { class: "section-title", text: "Community Case Files" })
  );

  if (!approved.length && !mine.length) {
    mount.append(
      el("div", { class: "empty-state" }, [
        el("div", { class: "empty-title", text: "No Community Files Yet" }),
        el("p", {
          class: "empty-text",
          text: "Submitted case files appear here once a moderator approves them.",
        }),
      ])
    );
    return;
  }

  if (approved.length) {
    mount.append(
      el("p", {
        style: "color:var(--text-muted);margin-bottom:1rem",
        text: "Published community files (approved by a moderator).",
      }),
      el(
        "div",
        { class: "article-grid" },
        approved.map((s) =>
          el("a", { class: "card card-hover article-card", href: `/user-article/${s.id}` }, [
            el("div", { class: "card-index" }, [el("span", { text: "COMMUNITY" })]),
            el("h3", { class: "card-title", text: s.title }),
            el("p", {
              class: "card-summary",
              text: String(s.content || "").slice(0, 180),
            }),
            el("div", { class: "card-footer" }, [
              el("span", { text: s.category || "unsolved" }),
              el("span", { text: formatDate(s.created_at) }),
            ]),
          ])
        )
      )
    );
  }

  if (mine.length) {
    mount.append(
      el("h3", {
        style: "font-family:var(--font-display);font-size:1.5rem;color:var(--bone);margin:2rem 0 1rem",
        text: "Your submissions",
      }),
      el(
        "div",
        { style: "display:grid;gap:1rem" },
        mine.map((s) =>
          el("a", {
            class: "card card-hover",
            href: `/user-article/${s.id}`,
            style: "padding:1.1rem 1.25rem;display:block;text-decoration:none",
          }, [renderSubmissionCard(s, { showStatus: true })])
        )
      )
    );
  }
}
