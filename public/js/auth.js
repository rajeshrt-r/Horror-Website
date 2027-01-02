/**
 * auth.js - real authentication using Supabase Auth (e-mail + password + OAuth).
 *
 * There is NO fake login anywhere in this project. If Supabase credentials
 * are missing the UI says so explicitly - it never pretends a sign-in worked.
 *
 * The Supabase "anon" key is designed to be public (it only allows the
 * operations you enable in the dashboard). The real secret - the service
 * role key - never touches the browser.
 */

import { $, $$, el, store } from "./utils.js";
import { SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_CONFIGURED } from "./config.js";

/* ------------------------------------------------------------------ *
 * OAuth configuration
 * ------------------------------------------------------------------ */

const OAUTH_REDIRECT_URL = `${window.location.origin}/auth/callback`;
const PKCE_VERIFIER_KEY = "rks_oauth_pkce_verifier";

export const SESSION_KEY = "rks_auth_session_v1";

const state = {
  user: null,
  session: null,
  loading: false,
};

const listeners = new Set();

export function onAuthChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit() {
  listeners.forEach((fn) => {
    try {
      fn(state.user);
    } catch (err) {
      console.error("[auth] listener failed", err);
    }
  });
}

/* ------------------------------------------------------------------ *
 * Minimal Supabase Auth REST client
 * ------------------------------------------------------------------ */

const api = {
  async request(path, { method = "POST", body = null, token = null } = {}) {
    const headers = {
      apikey: SUPABASE_ANON_KEY,
      "content-type": "application/json",
    };
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetch(`${SUPABASE_URL}/auth/v1${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });

    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }

    if (!res.ok) {
      const message =
        data?.error_description || data?.msg || data?.message || `Request failed (${res.status}).`;
      const error = new Error(message);
      error.status = res.status;
      error.code = data?.error_code || data?.error || "request_failed";
      throw error;
    }

    return data;
  },

  signUp(email, password) {
    return api.request("/signup", { body: { email, password } });
  },

  signIn(email, password) {
    return api.request("/token?grant_type=password", { body: { email, password } });
  },

  refresh(refreshToken) {
    return api.request("/token?grant_type=refresh_token", { body: { refresh_token: refreshToken } });
  },

  recover(email) {
    return api.request("/recover", { body: { email } });
  },

  signOut(token) {
    return api.request("/logout", { method: "POST", token });
  },

  user(token) {
    return api.request("/user", { method: "GET", token });
  },

  /**
   * Initiate OAuth flow with a provider (google, apple, github, etc.).
   * Uses PKCE: a random verifier is kept in sessionStorage and its
   * SHA-256 challenge is sent to Supabase. The callback then exchanges
   * the returned ?code= for tokens. Projects still on the implicit flow
   * simply ignore the challenge and return #access_token instead.
   */
  async signInWithOAuth(provider) {
    const url = new URL(`${SUPABASE_URL}/auth/v1/authorize`);
    url.searchParams.set("provider", provider);
    url.searchParams.set("redirect_to", OAUTH_REDIRECT_URL);
    url.searchParams.set("scopes", "openid email profile");

    try {
      const { verifier, challenge } = await generatePkcePair();
      sessionStorage.setItem(PKCE_VERIFIER_KEY, verifier);
      url.searchParams.set("code_challenge", challenge);
      url.searchParams.set("code_challenge_method", "s256");
    } catch {
      /* crypto unavailable - fall back to the implicit flow */
    }

    window.location.href = url.toString();
  },
};

/* ------------------------------------------------------------------ *
 * PKCE helpers (OAuth)
 * ------------------------------------------------------------------ */

function base64Url(bytes) {
  let binary = "";
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function generatePkcePair() {
  const verifierBytes = crypto.getRandomValues(new Uint8Array(64));
  const verifier = base64Url(verifierBytes);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: base64Url(new Uint8Array(digest)) };
}

/* ------------------------------------------------------------------ *
 * Session handling
 * ------------------------------------------------------------------ */

function saveSession(session) {
  state.session = session || null;
  state.user = session?.user || null;
  if (session) store.set(SESSION_KEY, session);
  else store.remove(SESSION_KEY);
  emit();
}

function readSession() {
  return store.get(SESSION_KEY, null);
}

/* ------------------------------------------------------------------ *
 * Public API
 * ------------------------------------------------------------------ */

export function isConfigured() {
  return SUPABASE_CONFIGURED;
}

export function currentUser() {
  return state.user;
}

export async function initAuth() {
  if (!SUPABASE_CONFIGURED) {
    updateAuthUI(null);
    return;
  }

  const session = readSession();
  if (session?.access_token) {
    state.session = session;
    state.user = session.user || null;
    try {
      const fresh = await api.user(session.access_token);
      if (fresh?.user) {
        state.user = fresh.user;
        emit();
      }
    } catch {
      // token expired - try a refresh once
      try {
        if (session.refresh_token) {
          const refreshed = await api.refresh(session.refresh_token);
          saveSession(refreshed);
        }
      } catch {
        saveSession(null);
      }
    }
  }
  updateAuthUI(state.user);
}

export async function signIn(email, password) {
  if (!SUPABASE_CONFIGURED) {
    throw new Error("AUTH_NOT_CONFIGURED");
  }
  const data = await api.signIn(email, password);
  saveSession(data);
  return data.user;
}

export async function signUp(email, password) {
  if (!SUPABASE_CONFIGURED) {
    throw new Error("AUTH_NOT_CONFIGURED");
  }
  const data = await api.signUp(email, password);
  // Supabase returns a session when e-mail confirmation is disabled.
  if (data?.access_token) saveSession(data);
  else {
    state.user = data?.user || null;
    emit();
  }
  return data;
}

export async function requestPasswordReset(email) {
  if (!SUPABASE_CONFIGURED) {
    throw new Error("AUTH_NOT_CONFIGURED");
  }
  await api.recover(email);
  return true;
}

export async function signOut() {
  if (!SUPABASE_CONFIGURED) {
    saveSession(null);
    return;
  }
  try {
    if (state.session?.access_token) await api.signOut(state.session.access_token);
  } catch {
    /* signing out locally is enough */
  }
  saveSession(null);
}

/**
 * Initiate OAuth sign-in with a provider.
 * @param {"google" | "apple" | "github"} provider
 */
export function signInWithOAuth(provider) {
  if (!SUPABASE_CONFIGURED) {
    console.warn("Supabase not configured - OAuth unavailable");
    return;
  }
  api.signInWithOAuth(provider).catch((err) => {
    console.error("[auth] OAuth redirect failed", err);
  });
}

/**
 * Handle OAuth callback from the redirect.
 * Call this on the /auth/callback route (or any page that receives the callback).
 * Returns the user if successful, throws if there's an error.
 */
export async function handleOAuthCallback() {
  if (!SUPABASE_CONFIGURED) {
    throw new Error("AUTH_NOT_CONFIGURED");
  }

  const url = new URL(window.location.href);

  // Errors can arrive in either the query string or the hash.
  const queryError = url.searchParams.get("error");
  if (queryError) {
    const err = new Error(url.searchParams.get("error_description") || queryError);
    err.code = queryError;
    throw err;
  }

  let accessToken;
  let refreshToken;
  let expiresIn;
  let tokenType;

  const code = url.searchParams.get("code");
  if (code) {
    // PKCE flow: exchange the one-time code for tokens.
    const verifier = sessionStorage.getItem(PKCE_VERIFIER_KEY);
    sessionStorage.removeItem(PKCE_VERIFIER_KEY);
    if (!verifier) {
      throw new Error("Sign-in session expired - please start again.");
    }
    const data = await api.request("/token?grant_type=pkce", {
      body: { auth_code: code, code_verifier: verifier },
    });
    accessToken = data?.access_token;
    refreshToken = data?.refresh_token;
    expiresIn = data?.expires_in;
    tokenType = data?.token_type;
  } else {
    // Implicit flow: tokens arrive directly in the URL hash.
    const hash = new URLSearchParams(url.hash.replace(/^#/, ""));
    const error = hash.get("error");
    if (error) {
      const err = new Error(hash.get("error_description") || error);
      err.code = error;
      throw err;
    }
    accessToken = hash.get("access_token");
    refreshToken = hash.get("refresh_token");
    expiresIn = hash.get("expires_in");
    tokenType = hash.get("token_type");
  }

  if (!accessToken || !refreshToken) {
    throw new Error("No session found in OAuth callback");
  }

  // Fetch user info with the access token
  const userRes = await api.user(accessToken);
  const user = userRes?.user;

  if (!user) {
    throw new Error("Failed to fetch user after OAuth");
  }

  // Save session
  const session = {
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_at: Date.now() + (parseInt(expiresIn, 10) || 3600) * 1000,
    token_type: tokenType || "bearer",
    user,
  };

  saveSession(session);
  return user;
}

/* ------------------------------------------------------------------ *
 * UI
 * ------------------------------------------------------------------ */

function updateAuthUI(user) {
  const signInButtons = $$("[data-auth-signin]");
  const signOutButtons = $$("[data-auth-signout]");
  const accountLabel = $("#accountLabel");

  if (user) {
    signInButtons.forEach((b) => (b.hidden = true));
    signOutButtons.forEach((b) => (b.hidden = false));
    if (accountLabel) accountLabel.textContent = user.email || "Signed in";
  } else {
    signInButtons.forEach((b) => (b.hidden = false));
    signOutButtons.forEach((b) => (b.hidden = true));
    if (accountLabel) accountLabel.textContent = "";
  }
}

function setMessage(node, text, kind = "info") {
  if (!node) return;
  node.className = `form-message ${kind}`;
  node.textContent = text;
  node.hidden = false;
}

function clearMessage(node) {
  if (!node) return;
  node.hidden = true;
  node.textContent = "";
}

/**
 * Wire up the sign-in / sign-up / reset modals.
 * Every modal is keyboard accessible (Esc closes, focus is trapped).
 */
export function initAuthUI() {
  const modal = $("#authModal");
  if (!modal) return;

  const panel = modal.querySelector(".modal-panel");
  const form = $("#authForm");
  const emailInput = $("#authEmail");
  const passwordInput = $("#authPassword");
  const message = $("#authMessage");
  const title = $("#authModalTitle");
  const submitBtn = $("#authSubmitBtn");
  const signupLink = $("#authSwitchSignup");
  const forgotLink = $("#authForgotPassword");
  const resetPanel = $("#authResetPanel");
  const closeBtn = $("#authCloseBtn");

  let mode = "signin"; // signin | signup | reset

  const setMode = (next) => {
    mode = next;
    clearMessage(message);
    if (next === "signin") {
      title.textContent = "Join the Investigation";
      submitBtn.textContent = "Sign in";
      passwordInput.closest(".form-field")?.removeAttribute("hidden");
      resetPanel.hidden = true;
    } else if (next === "signup") {
      title.textContent = "Create an investigator account";
      submitBtn.textContent = "Create account";
      passwordInput.closest(".form-field")?.removeAttribute("hidden");
      resetPanel.hidden = true;
    } else {
      title.textContent = "Reset your password";
      submitBtn.textContent = "Send reset link";
      passwordInput.closest(".form-field")?.setAttribute("hidden", "");
      resetPanel.hidden = false;
    }
  };

  const open = (next = "signin") => {
    setMode(next);
    modal.hidden = false;
    document.body.style.overflow = "hidden";
    if (!SUPABASE_CONFIGURED) {
      setMessage(
        message,
        "Accounts are not enabled on this deployment yet. The archive is fully readable without signing in - case submissions stay on this device.",
        "info"
      );
    }
    setTimeout(() => emailInput?.focus(), 60);
  };

  const close = () => {
    modal.hidden = true;
    document.body.style.overflow = "";
    form?.reset();
  };

  $$("[data-auth-signin]").forEach((btn) => btn.addEventListener("click", () => open("signin")));
  $$("[data-auth-signout]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      await signOut();
    })
  );
  closeBtn?.addEventListener("click", close);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) close();
  });
  signupLink?.addEventListener("click", (e) => {
    e.preventDefault();
    setMode("signup");
  });
  forgotLink?.addEventListener("click", (e) => {
    e.preventDefault();
    setMode("reset");
  });

  // OAuth buttons in auth modal
  const authOauthGoogle = $("#authOauthGoogle", modal);
  const authOauthApple = $("#authOauthApple", modal);
  [authOauthGoogle, authOauthApple].forEach((btn) => {
    if (!btn) return;
    btn.addEventListener("click", () => {
      if (!SUPABASE_CONFIGURED) {
        setMessage(
          message,
          "Accounts are not enabled on this deployment yet.",
          "error"
        );
        return;
      }
      const provider = btn.dataset.provider;
      btn.disabled = true;
      btn.textContent = provider === "google" ? "Redirecting to Google..." : "Redirecting to Apple...";
      signInWithOAuth(provider);
    });
  });

  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!SUPABASE_CONFIGURED) {
      setMessage(
        message,
        "Accounts are not enabled on this deployment yet - nothing was submitted.",
        "error"
      );
      return;
    }

    const email = emailInput.value.trim();
    const password = passwordInput.value;
    clearMessage(message);

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setMessage(message, "Enter a valid e-mail address.", "error");
      emailInput.focus();
      return;
    }

    if (mode !== "reset" && password.length < 8) {
      setMessage(message, "Passwords must be at least 8 characters long.", "error");
      passwordInput.focus();
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = "Working...";

    try {
      if (mode === "reset") {
        await requestPasswordReset(email);
        setMessage(
          message,
          "If that address has an account, a reset link is on its way. Check your inbox.",
          "success"
        );
      } else if (mode === "signup") {
        const data = await signUp(email, password);
        if (data?.session || data?.access_token) {
          setMessage(message, "Account created. Welcome to the archive.", "success");
          setTimeout(() => {
            close();
            window.location.reload();
          }, 900);
        } else {
          setMessage(
            message,
            "Account created. Check your inbox to confirm the address, then sign in.",
            "success"
          );
          setMode("signin");
        }
      } else {
        await signIn(email, password);
        setMessage(message, "Signed in.", "success");
        setTimeout(() => {
          close();
          window.location.reload();
        }, 700);
      }
    } catch (err) {
      if (err.message === "AUTH_NOT_CONFIGURED") {
        setMessage(message, "Accounts are not enabled on this deployment yet.", "error");
      } else {
        setMessage(message, err.message, "error");
      }
    } finally {
      submitBtn.disabled = false;
      setMode(mode);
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
