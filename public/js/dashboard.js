/**
 * dashboard.js - Author dashboard for managing case submissions.
 *
 * Requires 'author' role (stored in Supabase app_metadata or profiles table).
 * Any signed-in user without the role sees an access-denied view.
 */

import { $, $$, el, formatDate, mdToHtml, store } from "./utils.js";
import { SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_CONFIGURED } from "./config.js";
import {
  currentUser,
  onAuthChange,
  signOut,
  signInWithOAuth,
  signIn,
  signUp,
  requestPasswordReset,
  SESSION_KEY,
} from "./auth.js";
import { loadSubmissions, getMine, submitCase } from "./submissions.js";

const state = {
  submissions: [],
  loading: false,
  activeTab: "all",
};

const ROLE_KEY = "rks_user_role_v1";
const ROLE_CACHE_TTL = 15 * 60 * 1000; // re-check the role at most every 15 min

// Roles allowed to open the dashboard at all.
const DASHBOARD_ROLES = ["author", "moderator", "admin"];
// Roles that additionally see the moderation queue.
const MODERATOR_ROLES = ["moderator", "admin"];

/* ------------------------------------------------------------------ *
 * Supabase REST helpers (server-side checks use service role via edge functions ideally,
 * but for now we use anon key with RLS - the backend will enforce ownership)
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
 * Role checking
 * ------------------------------------------------------------------ */

function getCachedRole(userId) {
  const cached = store.get(ROLE_KEY, null);
  if (
    cached &&
    typeof cached === "object" &&
    cached.userId === userId &&
    cached.at &&
    Date.now() - cached.at < ROLE_CACHE_TTL
  ) {
    return cached.role;
  }
  return null;
}

function setCachedRole(userId, role) {
  if (role) store.set(ROLE_KEY, { userId, role, at: Date.now() });
  else store.remove(ROLE_KEY);
}

async function fetchUserRole(token, userId) {
  if (!token) return null;
  try {
    // Check app_metadata first (set by Supabase admin or via custom claims)
    const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const data = await res.json();
      const role = data?.app_metadata?.role || data?.user_metadata?.role;
      if (role) return role;
    }
  } catch {
    /* fall through */
  }
  // Fall back to the profiles table (role column managed by moderators).
  if (userId) {
    try {
      const rows = await rest("profiles", {
        query: { id: `eq.${userId}`, select: "role" },
        token,
      });
      const role = Array.isArray(rows) ? rows[0]?.role : null;
      if (role) return role;
    } catch {
      /* no profile row or RLS blocked - stay roleless */
    }
  }
  return null;
}

/**
 * The signed-in user's role ("reader" | "author" | "moderator" | "admin"),
 * or null when unknown / not signed in.
 */
export async function getUserRole() {
  if (!SUPABASE_CONFIGURED) return null;
  const user = currentUser();
  if (!user) return null;

  const token = store.get(SESSION_KEY, null)?.access_token;
  let role = getCachedRole(user.id);

  if (!role && token) {
    role = await fetchUserRole(token, user.id);
    if (role) setCachedRole(user.id, role);
  }
  return role;
}

/* ------------------------------------------------------------------ *
 * Dashboard data loading
 * ------------------------------------------------------------------ */

export async function loadDashboardData() {
  if (!SUPABASE_CONFIGURED) return { submissions: localDrafts() };

  const token = store.get(SESSION_KEY, null)?.access_token;
  if (!token) return { submissions: [] };

  const user = currentUser();
  if (!user) return { submissions: [] };

  try {
    // Fetch all submissions for this author (including pending/approved/rejected)
    const data = await rest("submissions", {
      query: { author_id: `eq.${user.id}`, select: "*", order: "created_at.desc" },
      token,
    });
    state.submissions = Array.isArray(data) ? data : [];
    return { submissions: state.submissions };
  } catch {
    state.submissions = [];
    return { submissions: [] };
  }
}

function localDrafts() {
  const list = store.get("rks_local_submissions_v1", []);
  return Array.isArray(list) ? list : [];
}

/* ------------------------------------------------------------------ *
 * Dashboard rendering
 * ------------------------------------------------------------------ */

export async function renderDashboard(mount) {
  if (!mount) return;
  mount.textContent = "";

  // Check auth
  const user = currentUser();
  if (!user) {
    mount.append(renderNotSignedIn());
    return;
  }

  // Check dashboard role (author, moderator or admin)
  const role = await getUserRole();
  if (!role || !DASHBOARD_ROLES.includes(role)) {
    mount.append(renderAccessDenied(user));
    return;
  }
  const canModerate = MODERATOR_ROLES.includes(role);

  // Render dashboard
  mount.append(
    el("header", { class: "dashboard-header" }, [
      el("div", { class: "dashboard-header-inner" }, [
        el("h1", { class: "dashboard-title", text: "Investigator Dashboard" }),
        el("div", { class: "dashboard-user" }, [
          el("span", { class: "user-badge", text: role.charAt(0).toUpperCase() + role.slice(1) }),
          el("span", { text: user.email || "Investigator" }),
          el("button", { class: "btn-ghost", type: "button", onclick: () => signOut(), text: "Sign out" }),
        ]),
      ]),
    ]),
    el("main", { class: "dashboard-main" }, [
      el("nav", { class: "dashboard-tabs", "aria-label": "Submission filters" }, [
        el("button", { class: "tab-btn active", "data-tab": "all", text: "All submissions" }),
        el("button", { class: "tab-btn", "data-tab": "pending", text: "Pending" }),
        el("button", { class: "tab-btn", "data-tab": "approved", text: "Approved" }),
        el("button", { class: "tab-btn", "data-tab": "rejected", text: "Rejected" }),
        el("button", { class: "tab-btn", "data-tab": "draft", text: "Local drafts" }),
        ...(canModerate
          ? [el("button", { class: "tab-btn", "data-tab": "moderation", text: "Moderation" })]
          : []),
      ]),
      el("div", { id: "dashboardList", class: "dashboard-list" }, [
        el("div", { class: "loading" }, [el("span", { text: "Loading case files..." })]),
      ]),
      el("div", { class: "dashboard-actions" }, [
        el("button", { class: "btn-primary", id: "newSubmissionBtn", type: "button", text: "File new case" }),
      ]),
    ])
  );

  // Wire up tabs
  const renderActiveTab = () => {
    if (state.activeTab === "moderation") renderModerationTab(mount);
    else renderSubmissionsList(mount);
  };
  $$(".tab-btn", mount).forEach((btn) => {
    btn.addEventListener("click", () => {
      $$(".tab-btn", mount).forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.activeTab = btn.dataset.tab;
      renderActiveTab();
    });
  });

  // New submission button
  $("#newSubmissionBtn", mount)?.addEventListener("click", () => openSubmissionModal(mount));

  // Initial load
  await loadDashboardData();
  renderSubmissionsList(mount);

  // Listen for auth changes - register once, not on every dashboard render.
  wireAuthRedirect();
}

let authRedirectWired = false;
function wireAuthRedirect() {
  if (authRedirectWired) return;
  authRedirectWired = true;
  onAuthChange((u) => {
    if (!u) {
      window.location.href = "/login";
    }
  });
}

function renderNotSignedIn() {
  return el("div", { class: "dashboard-empty" }, [
    el("div", { class: "empty-icon", "aria-hidden": "true", text: "🔐" }),
    el("h2", { text: "Sign in to access the dashboard" }),
    el("p", { text: "You need an investigator account with author privileges to manage case files." }),
    el("div", { class: "empty-actions" }, [
      el("a", { class: "btn-primary", href: "/login", text: "Sign in" }),
      el("a", { class: "btn-outline", href: "/articles", text: "Browse archive" }),
    ]),
  ]);
}

function renderAccessDenied(user) {
  return el("div", { class: "dashboard-empty" }, [
    el("div", { class: "empty-icon", "aria-hidden": "true", text: "🚫" }),
    el("h2", { text: "Author access required" }),
    el("p", { text: `Signed in as ${user.email || "Investigator"}, but this account does not have author privileges.` }),
    el("p", { style: "color:var(--text-muted);font-size:0.9rem;margin-top:1rem", text: "Contact an archive administrator to request author access." }),
    el("div", { class: "empty-actions" }, [
      el("button", { class: "btn-ghost", type: "button", onclick: () => signOut(), text: "Sign out" }),
      el("a", { class: "btn-outline", href: "/articles", text: "Browse archive" }),
    ]),
  ]);
}

function renderSubmissionsList(mount) {
  const list = $("#dashboardList", mount);
  if (!list) return;

  let filtered = state.submissions;

  if (state.activeTab !== "all") {
    filtered = state.submissions.filter((s) => s.status === state.activeTab);
  }

  // Add local drafts for "draft" tab
  if (state.activeTab === "draft" || state.activeTab === "all") {
    const drafts = localDrafts().map((d) => ({ ...d, _local: true }));
    if (state.activeTab === "draft") {
      filtered = drafts;
    } else {
      filtered = [...filtered, ...drafts];
    }
  }

  list.textContent = "";

  if (!filtered.length) {
    list.append(
      el("div", { class: "empty-state" }, [
        el("div", { class: "empty-title", text: "No submissions yet" }),
        el("p", { class: "empty-text", text: state.activeTab === "all" ? "Your case files will appear here." : `No ${state.activeTab} submissions.` }),
        el("button", { class: "btn-primary", type: "button", onclick: () => openSubmissionModal(mount), text: "File your first case" }),
      ])
    );
    return;
  }

  const grid = el("div", { class: "dashboard-grid" });
  filtered.forEach((sub) => grid.append(renderDashboardCard(sub)));
  list.append(grid);
}

function renderDashboardCard(sub) {
  const isLocal = sub._local || sub.status === "local-draft";
  const statusClass = isLocal ? "badge-draft" : `badge-${sub.status}`;
  const statusText = isLocal ? "Local draft" : sub.status.charAt(0).toUpperCase() + sub.status.slice(1);

  const card = el("article", { class: `dashboard-card status-${sub.status || "draft"}` }, [
    el("div", { class: "card-header" }, [
      el("h3", { class: "card-title", text: sub.title }),
      el("span", { class: `badge ${statusClass}`, text: statusText }),
    ]),
    el("div", { class: "card-meta" }, [
      el("span", { text: `Section: ${sub.category || "unsolved"}` }),
      el("span", { text: `Filed: ${formatDate(sub.created_at)}` }),
      el("span", { text: `Words: ~${(sub.content || "").split(/\s+/).length}` }),
    ]),
    el("p", { class: "card-excerpt", text: String(sub.content || "").slice(0, 200) + "..." }),
    el("div", { class: "card-actions" }, [
      el("a", { class: "btn-outline btn-sm", href: `/user-article/${sub.id}`, text: "View" }),
      !isLocal && sub.status === "pending"
        ? el("button", { class: "btn-ghost btn-sm", type: "button", "data-delete": sub.id, text: "Withdraw" })
        : isLocal
        ? el("button", { class: "btn-primary btn-sm", type: "button", "data-publish": sub.id, text: "Publish to archive" })
        : null,
      isLocal
        ? el("button", { class: "btn-ghost btn-sm", type: "button", "data-edit": sub.id, text: "Edit draft" })
        : null,
      isLocal
        ? el("button", { class: "btn-danger btn-sm", type: "button", "data-delete-local": sub.id, text: "Delete" })
        : null,
    ].filter(Boolean)),
  ]);

  // Wire up actions
  card.querySelector("[data-delete]")?.addEventListener("click", () => withdrawSubmission(sub.id, card));
  card.querySelector("[data-publish]")?.addEventListener("click", () => publishLocalDraft(sub.id, card));
  card.querySelector("[data-edit]")?.addEventListener("click", () => editLocalDraft(sub, card));
  card.querySelector("[data-delete-local]")?.addEventListener("click", () => deleteLocalDraft(sub.id, card));

  return card;
}

/* ------------------------------------------------------------------ *
 * Moderation queue (moderator / admin role only)
 * ------------------------------------------------------------------ */

async function loadPendingSubmissions() {
  const token = store.get(SESSION_KEY, null)?.access_token;
  if (!token) return [];
  try {
    const data = await rest("submissions", {
      query: { status: "eq.pending", select: "*", order: "created_at.asc" },
      token,
    });
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

async function renderModerationTab(mount) {
  const list = $("#dashboardList", mount);
  if (!list) return;
  list.textContent = "";
  list.append(
    el("div", { class: "loading" }, [el("span", { text: "Loading pending submissions..." })])
  );

  const pending = await loadPendingSubmissions();
  list.textContent = "";

  if (!pending.length) {
    list.append(
      el("div", { class: "empty-state" }, [
        el("div", { class: "empty-title", text: "Queue is clear" }),
        el("p", { class: "empty-text", text: "No submissions are waiting for review." }),
      ])
    );
    return;
  }

  const grid = el("div", { class: "dashboard-grid" });
  pending.forEach((sub) => grid.append(renderModerationCard(sub, mount)));
  list.append(grid);
}

function renderModerationCard(sub, mount) {
  const card = el("article", { class: "dashboard-card status-pending" }, [
    el("div", { class: "card-header" }, [
      el("h3", { class: "card-title", text: sub.title }),
      el("span", { class: "badge badge-pending", text: "Pending" }),
    ]),
    el("div", { class: "card-meta" }, [
      el("span", { text: `Section: ${sub.category || "unsolved"}` }),
      el("span", { text: `Filed: ${formatDate(sub.created_at)}` }),
      el("span", { text: `By: ${sub.author_name || sub.author_email || "anonymous"}` }),
    ]),
    el("p", { class: "card-excerpt", text: String(sub.content || "").slice(0, 200) + "..." }),
    el("div", { class: "card-actions" }, [
      el("a", { class: "btn-outline btn-sm", href: `/user-article/${sub.id}`, text: "View" }),
      el("button", { class: "btn-primary btn-sm", type: "button", "data-approve": sub.id, text: "Approve" }),
      el("button", { class: "btn-ghost btn-sm", type: "button", "data-reject": sub.id, text: "Reject" }),
      el("button", { class: "btn-danger btn-sm", type: "button", "data-mod-delete": sub.id, text: "Delete" }),
    ]),
  ]);

  card.querySelector("[data-approve]")?.addEventListener("click", () =>
    moderateSubmission(sub.id, "approved", mount)
  );
  card.querySelector("[data-reject]")?.addEventListener("click", () =>
    moderateSubmission(sub.id, "rejected", mount)
  );
  card.querySelector("[data-mod-delete]")?.addEventListener("click", () =>
    moderateSubmission(sub.id, "deleted", mount)
  );

  return card;
}

async function moderateSubmission(id, status, mount) {
  const action =
    status === "approved" ? "Approve" : status === "rejected" ? "Reject" : "Permanently delete";
  if (!confirm(`${action} this submission?`)) return;

  const token = store.get(SESSION_KEY, null)?.access_token;
  if (!token) return;

  try {
    if (status === "deleted") {
      await rest("submissions", { method: "DELETE", token, query: { id: `eq.${id}` } });
    } else {
      await rest("submissions", {
        method: "PATCH",
        token,
        query: { id: `eq.${id}` },
        body: { status, updated_at: new Date().toISOString() },
      });
    }
    await renderModerationTab(mount);
  } catch (err) {
    alert(`Moderation failed: ${err.message}`);
  }
}

/* ------------------------------------------------------------------ *
 * Submission modal (create/edit)
 * ------------------------------------------------------------------ */

let submissionModal = null;
let submissionResolve = null;

function openSubmissionModal(mount, existing = null) {
  if (submissionModal) submissionModal.remove();

  const isEdit = !!existing;
  const isLocal = existing?._local || existing?.status === "local-draft";

  submissionModal = el("div", { class: "modal-overlay", role: "dialog", "aria-modal": "true", "aria-labelledby": "submitModalTitle" }, [
    el("div", { class: "modal-panel modal-lg" }, [
      el("header", { class: "modal-header" }, [
        el("h2", { id: "submitModalTitle", text: isEdit ? (isLocal ? "Edit local draft" : "Edit submission") : "File new case" }),
        el("button", { class: "modal-close", type: "button", "aria-label": "Close", onclick: () => closeSubmissionModal(null), text: "✕" }),
      ]),
      el("form", { id: "dashboardSubmitForm", class: "modal-form" }, [
        el("div", { class: "form-field" }, [
          el("label", { for: "dashTitle", text: "Case title" }),
          el("input", { id: "dashTitle", name: "title", type: "text", required: true, maxlength: 160, value: existing?.title || "" }),
        ]),
        el("div", { class: "form-field" }, [
          el("label", { for: "dashCategory", text: "Section" }),
          el("select", { id: "dashCategory", name: "category", required: true }, [
            el("option", { value: "unsolved", selected: existing?.category === "unsolved", text: "Unsolved Mysteries" }),
            el("option", { value: "paranormal", selected: existing?.category === "paranormal", text: "Paranormal" }),
            el("option", { value: "darkarchives", selected: existing?.category === "darkarchives", text: "Dark Archives" }),
          ]),
        ]),
        el("div", { class: "form-field" }, [
          el("label", { for: "dashContent", text: "Case description (Markdown)" }),
          el("textarea", { id: "dashContent", name: "content", required: true, rows: 16, value: existing?.content || "" }),
        ]),
        el("div", { id: "submitModalMessage", class: "form-message", hidden: true }),
        el("div", { class: "modal-footer" }, [
          el("button", { class: "btn-ghost", type: "button", onclick: () => closeSubmissionModal(null), text: "Cancel" }),
          el("button", { class: "btn-primary", type: "submit", text: isEdit ? "Save changes" : "Submit case" }),
        ]),
      ]),
    ]),
  ]);

  document.body.append(submissionModal);
  document.body.style.overflow = "hidden";

  const form = $("#dashboardSubmitForm", submissionModal);
  const message = $("#submitModalMessage", submissionModal);

  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    message.hidden = true;

    const submitBtn = form.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    submitBtn.textContent = "Working...";

    try {
      const data = {
        title: form.title.value.trim(),
        category: form.category.value,
        content: form.content.value.trim(),
        author: currentUser()?.email || "",
      };

      if (!data.title || !data.content) {
        throw new Error("Title and description are required.");
      }

      if (isEdit && isLocal) {
        // Update local draft
        updateLocalDraft(existing.id, data);
        closeSubmissionModal({ success: true, local: true });
      } else if (isEdit && !isLocal) {
        // Update remote submission (if still pending)
        if (existing.status !== "pending") {
          throw new Error("Only pending submissions can be edited.");
        }
        await updateRemoteSubmission(existing.id, data);
        closeSubmissionModal({ success: true });
      } else {
        // New submission
        const result = await submitCase(data);
        closeSubmissionModal({ success: true, ...result });
      }
    } catch (err) {
      message.className = "form-message error";
      message.textContent = err.message || "Failed to save.";
      message.hidden = false;
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = isEdit ? "Save changes" : "Submit case";
    }
  });

  // Focus trap
  const panel = submissionModal.querySelector(".modal-panel");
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

  setTimeout(() => $("#dashTitle", submissionModal)?.focus(), 60);

  return new Promise((resolve) => {
    submissionResolve = resolve;
  });
}

function closeSubmissionModal(result) {
  if (submissionModal) {
    submissionModal.remove();
    submissionModal = null;
    document.body.style.overflow = "";
  }
  if (submissionResolve) {
    submissionResolve(result);
    submissionResolve = null;
  }
}

function updateLocalDraft(id, data) {
  const list = localDrafts();
  const idx = list.findIndex((d) => d.id === id);
  if (idx >= 0) {
    list[idx] = { ...list[idx], ...data, updated_at: new Date().toISOString() };
    store.set("rks_local_submissions_v1", list);
  }
}

async function updateRemoteSubmission(id, data) {
  if (!SUPABASE_CONFIGURED) throw new Error("Not configured");
  const token = store.get(SESSION_KEY, null)?.access_token;
  if (!token) throw new Error("Not signed in");

  await rest(`submissions`, {
    method: "PATCH",
    token,
    query: { id: `eq.${id}`, author_id: `eq.${currentUser()?.id}` },
    body: {
      title: data.title,
      category: data.category,
      content: data.content,
    },
  });
}

async function withdrawSubmission(id, cardEl) {
  if (!confirm("Withdraw this submission? It will be removed from the review queue.")) return;
  try {
    const token = store.get(SESSION_KEY, null)?.access_token;
    await rest(`submissions`, {
      method: "DELETE",
      token,
      query: { id: `eq.${id}`, author_id: `eq.${currentUser()?.id}` },
    });
    cardEl.remove();
    await loadDashboardData();
  } catch (err) {
    alert("Failed to withdraw: " + err.message);
  }
}

async function publishLocalDraft(id, cardEl) {
  const draft = localDrafts().find((d) => d.id === id);
  if (!draft) return;

  try {
    const result = await submitCase({
      title: draft.title,
      category: draft.category,
      content: draft.content,
      author: draft.author_name || currentUser()?.email || "",
    });

    if (result.storage === "supabase") {
      // Remove local draft
      const list = localDrafts().filter((d) => d.id !== id);
      store.set("rks_local_submissions_v1", list);
      cardEl.remove();
      await loadDashboardData();
    } else {
      alert("Could not publish - Supabase not configured.");
    }
  } catch (err) {
    alert("Failed to publish: " + err.message);
  }
}

function editLocalDraft(sub, cardEl) {
  closeSubmissionModal(null);
  openSubmissionModal(document.body, sub).then((result) => {
    if (result?.success) {
      cardEl.remove();
      loadDashboardData().then(() => renderSubmissionsList(document.querySelector("#dashboardMount")));
    }
  });
}

function deleteLocalDraft(id, cardEl) {
  if (!confirm("Delete this local draft permanently?")) return;
  const list = localDrafts().filter((d) => d.id !== id);
  store.set("rks_local_submissions_v1", list);
  cardEl.remove();
}

/* ------------------------------------------------------------------ *
 * Login page rendering
 * ------------------------------------------------------------------ */

export function renderLoginPage(mount) {
  if (!mount) return;
  mount.textContent = "";

  const user = currentUser();
  if (user) {
    // Already signed in, redirect to dashboard
    window.location.href = "/dashboard";
    return;
  }

  mount.append(
    el("main", { class: "login-page" }, [
      el("div", { class: "login-card" }, [
        el("div", { class: "login-header" }, [
          el("img", { src: "/assets/brand/logo.png", alt: "", class: "login-logo", width: "72", height: "72" }),
          el("h1", { text: "Investigator Login" }),
          el("p", { class: "login-tagline", text: "Access the author dashboard to manage your case files." }),
        ]),
        el("form", { id: "loginForm", class: "login-form" }, [
          el("div", { id: "loginMessage", class: "form-message", hidden: true }),

          el("div", { class: "form-field", id: "emailField" }, [
            el("label", { for: "loginEmail", text: "E-mail" }),
            el("input", { id: "loginEmail", name: "email", type: "email", autocomplete: "email", required: true, placeholder: "you@example.com" }),
          ]),
          el("div", { class: "form-field", id: "passwordField" }, [
            el("label", { for: "loginPassword", text: "Password" }),
            el("input", { id: "loginPassword", name: "password", type: "password", autocomplete: "current-password", required: true, minlength: 8 }),
          ]),
          el("div", { class: "form-options" }, [
            el("label", { class: "checkbox-label" }, [
              el("input", { type: "checkbox", name: "remember", id: "loginRemember" }),
              el("span", { text: "Remember me" }),
            ]),
            el("a", { href: "#", id: "loginForgot", class: "forgot-link", text: "Forgot password?" }),
          ]),
          el("button", { class: "btn-primary btn-block", type: "submit", text: "Sign in" }),

          el("div", { class: "oauth-divider" }, [
            el("span", { text: "or continue with" }),
          ]),

          // OAuth buttons
          el("div", { class: "oauth-buttons" }, [
            el("button", {
              type: "button",
              class: "btn-oauth btn-oauth-google",
              id: "oauthGoogle",
              dataset: { provider: "google" },
              style: "background:var(--ink-900);color:var(--bone);border-color:var(--line);",
            }, [
              el("span", { class: "oauth-icon", html: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/><path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/></svg>` }),
              el("span", { text: "Continue with Google" }),
            ]),
            el("button", {
              type: "button",
              class: "btn-oauth btn-oauth-apple",
              id: "oauthApple",
              dataset: { provider: "apple" },
              style: "background:var(--ink-900);color:var(--bone);border-color:var(--line);",
            }, [
              el("span", { class: "oauth-icon", html: `<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.8-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M13 3.5c.73-.83 1.94-1.46 2.94-1.5.13 1.17-.34 2.35-1.04 3.19-.69.85-1.83 1.51-2.95 1.42-.15-1.15.41-2.35 1.05-3.11z"/></svg>` }),
              el("span", { text: "Continue with Apple" }),
            ]),
          ]),
        ]),
        el("div", { class: "login-footer" }, [
          el("p", { text: "Don't have an account?" }),
          el("button", { class: "btn-link", type: "button", id: "loginSwitchSignup", text: "Create one" }),
        ]),
        !SUPABASE_CONFIGURED && el("div", { class: "login-notice" }, [
          el("span", { "aria-hidden": "true", text: "ℹ" }),
          el("span", { text: "Accounts are not enabled on this deployment. The archive is fully readable without signing in." }),
        ]),
      ]),
      el("div", { class: "login-features" }, [
        el("h3", { text: "What you can do as an author" }),
        el("ul", {}, [
          el("li", { text: "Submit new case files for moderation" }),
          el("li", { text: "Track status: pending, approved, rejected" }),
          el("li", { text: "Edit or withdraw pending submissions" }),
          el("li", { text: "Manage local drafts offline" }),
        ]),
      ]),
    ])
  );

  // Wire up form
  const form = $("#loginForm", mount);
  const message = $("#loginMessage", mount);
  const forgotLink = $("#loginForgot", mount);
  const signupLink = $("#loginSwitchSignup", mount);

  let mode = "signin"; // signin | signup | reset

  const setMode = (next) => {
    mode = next;
    message.hidden = true;
    message.textContent = "";
    message.className = "form-message";
    if (next === "signin") {
      form.querySelector('button[type="submit"]').textContent = "Sign in";
      $("#loginPassword", form).closest(".form-field").hidden = false;
      forgotLink.hidden = false;
      signupLink.textContent = "Create one";
      signupLink.previousElementSibling.textContent = "Don't have an account?";
    } else if (next === "signup") {
      form.querySelector('button[type="submit"]').textContent = "Create account";
      $("#loginPassword", form).closest(".form-field").hidden = false;
      forgotLink.hidden = true;
      signupLink.textContent = "Back to sign in";
      signupLink.previousElementSibling.textContent = "Already have an account?";
    } else {
      form.querySelector('button[type="submit"]').textContent = "Send reset link";
      $("#loginPassword", form).closest(".form-field").hidden = true;
      forgotLink.hidden = true;
      signupLink.textContent = "Back to sign in";
      signupLink.previousElementSibling.textContent = "Remember your password?";
    }
  };

  forgotLink?.addEventListener("click", (e) => {
    e.preventDefault();
    setMode("reset");
  });

  signupLink?.addEventListener("click", (e) => {
    e.preventDefault();
    setMode(mode === "signin" ? "signup" : "signin");
  });

  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!SUPABASE_CONFIGURED) {
      message.className = "form-message error";
      message.textContent = "Accounts are not enabled on this deployment yet.";
      message.hidden = false;
      return;
    }

    const email = form.email.value.trim();
    const password = form.password.value;
    message.hidden = true;

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      message.className = "form-message error";
      message.textContent = "Enter a valid e-mail address.";
      message.hidden = false;
      return;
    }

    if (mode !== "reset" && password.length < 8) {
      message.className = "form-message error";
      message.textContent = "Passwords must be at least 8 characters.";
      message.hidden = false;
      return;
    }

    const submitBtn = form.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    submitBtn.textContent = "Working...";

    try {
      if (mode === "reset") {
        await requestPasswordReset(email);
        message.className = "form-message success";
        message.textContent = "If that address has an account, a reset link is on its way.";
        message.hidden = false;
        setMode("signin");
      } else if (mode === "signup") {
        const data = await signUp(email, password);
        message.className = "form-message success";
        if (data?.access_token || data?.session) {
          message.textContent = "Account created. Redirecting...";
          setTimeout(() => (window.location.href = "/dashboard"), 900);
        } else {
          message.textContent = "Account created. Check your inbox to confirm, then sign in.";
          setMode("signin");
        }
        message.hidden = false;
      } else {
        await signIn(email, password);
        window.location.href = "/dashboard";
      }
    } catch (err) {
      message.className = "form-message error";
      message.textContent = err.message;
      message.hidden = false;
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = mode === "signin" ? "Sign in" : mode === "signup" ? "Create account" : "Send reset link";
    }
  });

  // OAuth buttons
  const oauthGoogle = $("#oauthGoogle", mount);
  const oauthApple = $("#oauthApple", mount);
  [oauthGoogle, oauthApple].forEach((btn) => {
    if (!btn) return;
    btn.addEventListener("click", () => {
      if (!SUPABASE_CONFIGURED) {
        message.className = "form-message error";
        message.textContent = "Accounts are not enabled on this deployment yet.";
        message.hidden = false;
        return;
      }
      const provider = btn.dataset.provider;
      btn.disabled = true;
      btn.textContent = provider === "google" ? "Redirecting to Google..." : "Redirecting to Apple...";
      signInWithOAuth(provider);
    });
  });
}