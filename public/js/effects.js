/**
 * effects.js - atmospheric layer (fog, embers, blood drips, flicker) and the
 * "reduce effects" accessibility switch.
 *
 * Rules
 *  - Everything is disabled when the visitor turns on "Reduce effects" or
 *    when the OS asks for reduced motion.
 *  - Particle counts are capped so the page stays cheap on phones.
 *  - Nothing here blocks content - the effects are decorative only.
 */

import { $, $$, store } from "./utils.js";

const REDUCE_KEY = "rks_reduce_effects_v1";
const MAX_FOG = 8;
const MAX_EMBERS = 10;

const state = {
  enabled: true,
  fogTimer: null,
  emberTimer: null,
  driTimer: null,
};

function prefersReducedMotion() {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

/** Apply / remove the reduce-effects class on <html>. */
export function applyReduceEffects(reduce) {
  const html = document.documentElement;
  html.classList.toggle("reduce-effects", reduce);

  const btn = $("#reduceEffectsBtn");
  if (btn) {
    btn.setAttribute("aria-pressed", reduce ? "true" : "false");
    btn.title = reduce ? "Effects are reduced" : "Reduce effects (fog, embers, flicker)";
  }
  $$("[data-reduce-effects]").forEach((node) => {
    node.setAttribute("aria-pressed", reduce ? "true" : "false");
  });
}

export function isReduced() {
  return document.documentElement.classList.contains("reduce-effects");
}

/* ------------------------------------------------------------------ *
 * Fog
 * ------------------------------------------------------------------ */

function spawnFog() {
  if (isReduced()) return;
  const count = $$(".fog-particle").length;
  if (count >= MAX_FOG) return;

  const size = 140 + Math.random() * 220;
  const fog = document.createElement("div");
  fog.className = "fog-particle";
  fog.setAttribute("aria-hidden", "true");
  fog.style.width = `${size}px`;
  fog.style.height = `${size}px`;
  fog.style.left = `${-size / 2}px`;
  fog.style.top = `${Math.random() * 100}vh`;
  fog.style.animationDuration = `${28 + Math.random() * 30}s`;
  fog.style.opacity = "0";
  document.body.append(fog);

  setTimeout(() => fog.remove(), 60000);
}

/* ------------------------------------------------------------------ *
 * Embers
 * ------------------------------------------------------------------ */

function spawnEmber() {
  if (isReduced()) return;
  const count = $$(".ember").length;
  if (count >= MAX_EMBERS) return;

  const ember = document.createElement("span");
  ember.className = "ember";
  ember.setAttribute("aria-hidden", "true");
  const size = 1.5 + Math.random() * 2.5;
  ember.style.width = `${size}px`;
  ember.style.height = `${size}px`;
  ember.style.left = `${Math.random() * 100}vw`;
  ember.style.background = Math.random() > 0.5 ? "#a4161a" : "#d21f24";
  ember.style.boxShadow = "0 0 8px rgba(164,22,26,0.8)";
  ember.style.animationDuration = `${6 + Math.random() * 8}s`;
  document.body.append(ember);

  setTimeout(() => ember.remove(), 16000);
}

/* ------------------------------------------------------------------ *
 * Blood drips
 * ------------------------------------------------------------------ */

function spawnDrips() {
  if (isReduced()) return;
  if ($(".blood-drip-layer")) return;

  const layer = document.createElement("div");
  layer.className = "blood-drip-layer";
  layer.setAttribute("aria-hidden", "true");

  for (let i = 0; i < 3; i += 1) {
    const drip = document.createElement("i");
    drip.style.left = `${8 + Math.random() * 84}%`;
    drip.style.animationDelay = `${Math.random() * 6}s`;
    drip.style.animationDuration = `${6 + Math.random() * 5}s`;
    layer.append(drip);
  }
  document.body.append(layer);
}

/* ------------------------------------------------------------------ *
 * Hero vignette (pulsing crimson)
 * ------------------------------------------------------------------ */
export function initHeroVignette() {
  if (isReduced()) return;
  if (document.querySelector('.hero-vignette')) return;
  const vignette = document.createElement('div');
  vignette.className = 'hero-vignette';
  vignette.setAttribute('aria-hidden', 'true');
  document.body.append(vignette);
}

/* ------------------------------------------------------------------ *
 * Flicker effect on case titles and hero titles
 * ------------------------------------------------------------------ */
export function initFlicker() {
  if (isReduced()) return;
  const targets = $$(".hero-title, .case-title");
  targets.forEach((el) => {
    if (!el.classList.contains('flicker')) {
      el.classList.add('flicker');
    }
  });
}

/* ------------------------------------------------------------------ *
 * Typewriter effect on case-file first paragraph
 * ------------------------------------------------------------------ */
export function initTypewriter() {
  if (isReduced()) return;
  const firstPara = document.querySelector('.prose-body > p:first-of-type');
  if (!firstPara || firstPara.dataset.typewriterDone) return;
  firstPara.dataset.typewriterDone = '1';
  const text = firstPara.textContent;
  firstPara.textContent = '';
  firstPara.classList.add('typewriter');
  let i = 0;
  const interval = setInterval(() => {
    // Stop if the node was removed by a route change mid-animation.
    if (!firstPara.isConnected) {
      clearInterval(interval);
      return;
    }
    if (i < text.length) {
      firstPara.textContent += text[i];
      i++;
    } else {
      clearInterval(interval);
      firstPara.classList.remove('typewriter');
      firstPara.style.borderRight = 'none';
    }
  }, 25);
}

/* ------------------------------------------------------------------ *
 * Boot
 * ------------------------------------------------------------------ */

export function initEffects() {
  const stored = store.get(REDUCE_KEY, null);
  const systemReduced = prefersReducedMotion();

  state.enabled = stored === null ? !systemReduced : !stored;
  applyReduceEffects(!state.enabled);

  const toggleButtons = $$("#reduceEffectsBtn, [data-reduce-effects]");
  toggleButtons.forEach((node) => {
    node.addEventListener("click", () => {
      const reduce = !isReduced();
      applyReduceEffects(reduce);
      store.set(REDUCE_KEY, reduce);
      if (reduce) {
        clearEffects();
      } else {
        startEffects();
      }
    });
  });

  // react to an OS-level change
  const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  mq?.addEventListener?.("change", (e) => {
    if (store.get(REDUCE_KEY, null) === null) {
      applyReduceEffects(e.matches);
      if (e.matches) clearEffects();
      else startEffects();
    }
  });

  if (state.enabled) startEffects();

  // New horror atmosphere effects
  initHeroVignette();
  initFlicker();
}

function startEffects() {
  spawnDrips();
  state.fogTimer = setInterval(spawnFog, 4200);
  state.emberTimer = setInterval(spawnEmber, 2600);
  spawnFog();
  spawnEmber();
}

function clearEffects() {
  clearInterval(state.fogTimer);
  clearInterval(state.emberTimer);
  $$(".fog-particle, .ember").forEach((n) => n.remove());
  $$(".blood-drip-layer").forEach((n) => n.remove());
}

/** Pause the animation loop when the tab is hidden (saves battery). */
export function initVisibilityPause() {
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      clearInterval(state.fogTimer);
      clearInterval(state.emberTimer);
    } else if (state.enabled && !isReduced()) {
      state.fogTimer = setInterval(spawnFog, 4200);
      state.emberTimer = setInterval(spawnEmber, 2600);
    }
  });
}
