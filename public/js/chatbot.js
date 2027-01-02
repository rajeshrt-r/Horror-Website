/**
 * chatbot.js - the RKS "Investigation Assistant" chat panel.
 *
 * Behaviour
 *  - 5 modes (About RKS, Case Guide, Story Teller, Theory Lab, Random).
 *  - Streams the reply token by token from /api/chat (serverless backend).
 *  - The Anthropic key is NEVER in the browser - the browser only posts to
 *    the same-origin "/api/chat" endpoint.
 *  - On failure the optimistic user message is rolled back out of the
 *    history, a real error type is shown, and a Retry button is offered.
 *  - History is trimmed before every request and a daily limit is applied.
 */

import { $, $$, el, escapeHtml, mdToHtml, store, debounce } from "./utils.js";
import { CHAT_MODES, API_ENDPOINT, MAX_HISTORY_MESSAGES, MAX_MESSAGE_LENGTH, DAILY_MESSAGE_LIMIT } from "./config.js";

const HISTORY_KEY = "rks_chat_history_v1";
const COUNT_KEY = "rks_chat_count_v1";

/** Human readable text for every error code the backend can return. */
const ERROR_LABELS = {
  rate_limited: "Rate limit reached",
  daily_limit_reached: "Daily limit reached",
  network_error: "Network error",
  provider_error: "Model provider error",
  server_misconfigured: "Assistant not configured",
  history_too_long: "Conversation too long",
  bad_request: "Invalid request",
  empty_messages: "Empty message",
  stream_interrupted: "Response interrupted",
  method_not_allowed: "Invalid request method",
  offline: "You are offline",
  unknown: "Something went wrong",
};

const state = {
  open: false,
  mode: "about",
  history: [],
  busy: false,
  pendingRetry: null,
  dailyCount: 0,
};

/* ------------------------------------------------------------------ *
 * Persistence
 * ------------------------------------------------------------------ */

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

function loadDailyCount() {
  const stored = store.get(COUNT_KEY, null);
  if (!stored || stored.day !== todayKey()) {
    state.dailyCount = 0;
    store.set(COUNT_KEY, { day: todayKey(), count: 0 });
    return;
  }
  state.dailyCount = Number(stored.count) || 0;
}

function bumpDailyCount() {
  state.dailyCount += 1;
  store.set(COUNT_KEY, { day: todayKey(), count: state.dailyCount });
}

function saveHistory() {
  store.set(HISTORY_KEY, state.history.slice(-MAX_HISTORY_MESSAGES));
}

function loadHistory() {
  const stored = store.get(HISTORY_KEY, []);
  state.history = Array.isArray(stored)
    ? stored
        .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
        .slice(-MAX_HISTORY_MESSAGES)
    : [];
}

/* ------------------------------------------------------------------ *
 * UI helpers
 * ------------------------------------------------------------------ */

function messagesHost() {
  return $("#chatMessages");
}

function scrollToBottom() {
  const host = messagesHost();
  if (host) host.scrollTop = host.scrollHeight;
}

function addMessage(role, content, { html = false, className = "" } = {}) {
  const host = messagesHost();
  if (!host) return null;

  const bubble = el("div", { class: "chat-bubble" });
  if (html) bubble.innerHTML = content;
  else bubble.textContent = content;

  const msg = el("div", { class: `chat-msg chat-msg-${role} ${className}`.trim() }, [
    el("div", { class: "chat-msg-avatar", "aria-hidden": "true", text: role === "user" ? "YOU" : "RKS" }),
    bubble,
  ]);

  host.append(msg);
  scrollToBottom();
  return msg;
}

function showTyping() {
  const host = messagesHost();
  if (!host) return null;
  const msg = el("div", { class: "chat-msg chat-msg-bot" }, [
    el("div", { class: "chat-msg-avatar", "aria-hidden": "true", text: "RKS" }),
    el("div", { class: "chat-bubble" }, [
      el("div", { class: "chat-typing", "aria-label": "The assistant is typing" }, [
        el("span"),
        el("span"),
        el("span"),
      ]),
    ]),
  ]);
  host.append(msg);
  scrollToBottom();
  return msg;
}

function removeNode(node) {
  if (node && node.parentNode) node.parentNode.removeChild(node);
}

/* ------------------------------------------------------------------ *
 * Modes + chips
 * ------------------------------------------------------------------ */

function currentMode() {
  return CHAT_MODES.find((m) => m.id === state.mode) || CHAT_MODES[0];
}

function setMode(modeId, { announce = true } = {}) {
  const mode = CHAT_MODES.find((m) => m.id === modeId);
  if (!mode) return;

  state.mode = modeId;

  $$(".chat-mode").forEach((tab) => {
    const active = tab.dataset.mode === modeId;
    tab.setAttribute("aria-selected", active ? "true" : "false");
    tab.setAttribute("tabindex", active ? "0" : "-1");
  });

  renderChips(mode.suggestions);

  if (announce) {
    addMessage("system", mode.greeting);
  }
}

function renderChips(chips) {
  const host = $("#chatChips");
  if (!host) return;
  host.textContent = "";
  (chips || []).forEach((text) => {
    const chip = el("button", {
      class: "chat-chip",
      type: "button",
      text,
      onclick: () => {
        const input = $("#chatInput");
        if (input) {
          input.value = text;
          input.focus();
        }
        submit(text);
      },
    });
    host.append(chip);
  });
}

function updateLimitMeter(remaining) {
  const meter = $("#chatLimit");
  if (!meter) return;
  const left =
    typeof remaining === "number" ? remaining : Math.max(0, DAILY_MESSAGE_LIMIT - state.dailyCount);
  meter.textContent = `Messages left today: ${left}`;
  meter.classList.toggle("is-exhausted", left <= 0);
}

/* ------------------------------------------------------------------ *
 * Sending
 * ------------------------------------------------------------------ */

/** Strip obvious personal data before anything leaves the browser. */
function scrub(text) {
  return String(text || "")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email removed]")
    .replace(/(?:\+?\d[\d\s().-]{7,}\d)/g, "[number removed]");
}

async function submit(text) {
  const raw = String(text || "").trim();
  if (!raw || state.busy) return;

  const clean = scrub(raw).slice(0, MAX_MESSAGE_LENGTH);
  // Remember the question being sent so a failed request can be retried
  // verbatim - rollbackUserTurn() removes it from history on failure.
  state.pendingRetry = clean;

  if (!navigator.onLine) {
    showError("offline", "You appear to be offline. Reconnect and try again.");
    return;
  }

  const input = $("#chatInput");
  if (input) {
    input.value = "";
    input.style.height = "auto";
  }

  // optimistic UI
  addMessage("user", clean);
  state.history.push({ role: "user", content: clean });
  saveHistory();

  await requestAssistant();
}

/**
 * Ask the backend for a reply.
 * If anything fails the optimistic user turn is rolled back out of the
 * history so the next attempt is not sent twice.
 */
async function requestAssistant() {
  if (state.busy) return;
  state.busy = true;
  toggleControls();

  // The daily counter (not the trimmed history) is the real limit -
  // history is capped at MAX_HISTORY_MESSAGES which is below the limit.
  if (state.dailyCount >= DAILY_MESSAGE_LIMIT) {
    state.busy = false;
    toggleControls();
    showError(
      "daily_limit_reached",
      `You have reached the limit of ${DAILY_MESSAGE_LIMIT} messages per day. The counter resets at midnight UTC.`
    );
    return;
  }

  const typing = showTyping();
  const bubble = el("div", { class: "chat-bubble is-streaming" });
  let botMessage = null;
  let received = "";
  let lastRender = 0;

  try {
    const response = await fetch(API_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        mode: state.mode,
        messages: state.history.slice(-MAX_HISTORY_MESSAGES),
      }),
    });

    const contentType = response.headers.get("content-type") || "";

    if (!response.ok) {
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        /* non-JSON error body */
      }
      const code = payload?.error?.code || `http_${response.status}`;
      const message =
        payload?.error?.message || `The server returned HTTP ${response.status}.`;
      removeNode(typing);
      rollbackUserTurn();
      showError(code, message);
      if (typeof payload?.remaining === "number") updateLimitMeter(payload.remaining);
      return;
    }

    if (!contentType.includes("text/event-stream")) {
      // Non-streaming fallback: a plain JSON body.
      removeNode(typing);
      const payload = await response.json();
      const text = payload?.text || payload?.content || "";
      if (!text) {
        rollbackUserTurn();
        showError("empty_response", "The assistant returned an empty response.");
        return;
      }
      received = text;
      botMessage = addMessage("bot", "");
      botMessage.querySelector(".chat-bubble").innerHTML = mdToHtml(text);
    } else {
      // Streaming
      botMessage = el("div", { class: "chat-msg chat-msg-bot" }, [
        el("div", { class: "chat-msg-avatar", "aria-hidden": "true", text: "RKS" }),
        bubble,
      ]);
      messagesHost().append(botMessage);
      removeNode(typing);
      scrollToBottom();

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let streamError = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const chunks = buffer.split("\n\n");
        buffer = chunks.pop() || "";

        for (const chunk of chunks) {
          const eventLine = chunk.split("\n").find((l) => l.startsWith("event:"));
          const dataLine = chunk.split("\n").find((l) => l.startsWith("data:"));
          if (!dataLine) continue;
          let data;
          try {
            data = JSON.parse(dataLine.slice(5).trim());
          } catch {
            continue;
          }
          const type = eventLine ? eventLine.slice(6).trim() : data.type;

          if (type === "delta" && data.text) {
            received += data.text;
            // Re-render markdown at most every ~60ms - parsing the whole
            // reply on every token is O(n^2) and janky on long answers.
            const now = performance.now();
            if (now - lastRender > 60) {
              lastRender = now;
              bubble.innerHTML = mdToHtml(received);
              scrollToBottom();
            }
          } else if (type === "done") {
            if (typeof data.remaining === "number") updateLimitMeter(data.remaining);
          } else if (type === "error") {
            streamError = data.error || { code: "unknown", message: "The response failed." };
          }
        }
      }

      if (streamError) {
        removeNode(botMessage);
        rollbackUserTurn();
        showError(streamError.code, streamError.message);
        return;
      }

      if (!received.trim()) {
        removeNode(botMessage);
        rollbackUserTurn();
        showError("empty_response", "The assistant returned an empty response.");
        return;
      }

      // Final render so any tokens skipped by the throttle are shown.
      bubble.innerHTML = mdToHtml(received);
      scrollToBottom();
    }

    bubble.classList.remove("is-streaming");
    state.history.push({ role: "assistant", content: received });
    state.pendingRetry = null;
    saveHistory();
    bumpDailyCount();
    updateLimitMeter(Math.max(0, DAILY_MESSAGE_LIMIT - state.dailyCount));
  } catch (err) {
    removeNode(typing);
    if (botMessage && !received) removeNode(botMessage);
    rollbackUserTurn();
    showError("network_error", err?.message || "Could not reach the assistant.");
  } finally {
    state.busy = false;
    toggleControls();
    scrollToBottom();
  }
}

/**
 * Remove the last (optimistic) user turn from the history so the failed
 * question is not sent twice when the visitor presses Retry.
 */
function rollbackUserTurn() {
  for (let i = state.history.length - 1; i >= 0; i -= 1) {
    if (state.history[i].role === "user") {
      state.history.splice(i, 1);
      break;
    }
  }
  saveHistory();
}

function showError(code, message) {
  const title = ERROR_LABELS[code] || ERROR_LABELS.unknown;
  const msg = addMessage("error", "", { className: "chat-msg-error" });
  if (!msg) return;

  const bubble = msg.querySelector(".chat-bubble");
  bubble.innerHTML = "";

  bubble.append(
    el("div", { class: "chat-error-title", text: title }),
    el("div", { text: message || "Please try again." })
  );

  const retry = el("button", {
    class: "chat-retry-btn",
    type: "button",
    text: "↻ Retry",
    onclick: () => {
      // Prefer the question that actually failed (pendingRetry); the
      // history copy was rolled back, so the last user turn in history
      // may be an older question entirely.
      const retryText = state.pendingRetry;
      const lastUser = retryText
        ? null
        : [...state.history].reverse().find((m) => m.role === "user");
      const content = retryText || lastUser?.content;
      removeNode(msg);
      if (content) {
        state.history.push({ role: "user", content });
        saveHistory();
        requestAssistant();
      } else {
        showError("unknown", "Nothing left to retry. Type your question again.");
      }
    },
  });

  bubble.append(retry);
  scrollToBottom();
}

/* ------------------------------------------------------------------ *
 * Controls
 * ------------------------------------------------------------------ */

function toggleControls() {
  const send = $("#chatSend");
  const input = $("#chatInput");
  if (send) send.disabled = state.busy;
  if (input) input.disabled = state.busy;
}

function openChat() {
  const panel = $("#chatWindow");
  const fab = $("#chatFab");
  if (!panel) return;
  panel.hidden = false;
  panel.classList.add("is-open");
  state.open = true;
  if (fab) fab.hidden = true;
  setTimeout(() => $("#chatInput")?.focus(), 60);
}

function closeChat() {
  const panel = $("#chatWindow");
  const fab = $("#chatFab");
  if (!panel) return;
  panel.hidden = true;
  panel.classList.remove("is-open");
  state.open = false;
  if (fab) fab.hidden = false;
  $("#chatFab")?.focus();
}

function clearChat() {
  state.history = [];
  saveHistory();
  const host = messagesHost();
  if (host) host.textContent = "";
  setMode(state.mode, { announce: true });
}

/* ------------------------------------------------------------------ *
 * Boot
 * ------------------------------------------------------------------ */

export function initChatbot() {
  const panel = $("#chatWindow");
  if (!panel) return;

  loadDailyCount();
  loadHistory();

  // mode tabs
  const tabHost = $("#chatModes");
  if (tabHost) {
    tabHost.textContent = "";
    CHAT_MODES.forEach((mode) => {
      const tab = el("button", {
        class: "chat-mode",
        type: "button",
        role: "tab",
        "aria-selected": "false",
        "data-mode": mode.id,
        text: mode.label,
        onclick: () => setMode(mode.id),
        onkeydown: (e) => {
          if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
            e.preventDefault();
            const idx = CHAT_MODES.findIndex((m) => m.id === state.mode);
            const next =
              e.key === "ArrowRight"
                ? CHAT_MODES[(idx + 1) % CHAT_MODES.length]
                : CHAT_MODES[(idx - 1 + CHAT_MODES.length) % CHAT_MODES.length];
            setMode(next.id);
            $(`#chatModes .chat-mode[data-mode="${next.id}"]`)?.focus();
          }
        },
      });
      tabHost.append(tab);
    });
  }

  setMode("about", { announce: false });

  // restore the conversation
  const host = messagesHost();
  if (host) {
    host.textContent = "";
    if (state.history.length) {
      state.history.forEach((m) => addMessage(m.role, m.content));
    } else {
      addMessage("system", currentMode().greeting);
    }
  }

  // open / close
  $("#chatFab")?.addEventListener("click", openChat);
  $("#chatClose")?.addEventListener("click", closeChat);
  $("#chatClear")?.addEventListener("click", clearChat);

  // form
  const form = $("#chatForm");
  if (form) {
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const input = $("#chatInput");
      submit(input ? input.value : "");
    });
  }

  // auto-grow the textarea + Enter to send
  const input = $("#chatInput");
  if (input) {
    input.addEventListener("input", () => {
      input.style.height = "auto";
      input.style.height = `${Math.min(input.scrollHeight, 112)}px`;
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        form?.requestSubmit ? form.requestSubmit() : form?.dispatchEvent(new Event("submit"));
      }
    });
  }

  // the limit meter
  updateLimitMeter();

  // open the panel with a keyboard shortcut
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.open) closeChat();
    const activeTag = document.activeElement?.tagName || "";
    const typingElsewhere =
      /input|textarea|select|button/i.test(activeTag) || document.activeElement?.isContentEditable;
    if (e.key === "/" && !typingElsewhere) {
      e.preventDefault();
      openChat();
    }
  });
}

export { clearChat };
