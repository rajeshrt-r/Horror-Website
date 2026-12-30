/**
 * stage-deploy.mjs - build a clean deploy folder for static hosts.
 *
 * Only the public site is copied to dist/. Sources, tools, the README and the
 * _backup reference copy are never uploaded, so the old phone numbers in the
 * original single-file site can never become a public URL.
 *
 * Used by Netlify (see netlify.toml). Vercel deploys from the repo root and
 * uses .vercelignore for the same exclusions.
 */

import { cp, mkdir, rm } from "node:fs/promises";
import { existsSync } from "node:fs";

const OUT = "dist";

const FILES = [
  "index.html",
  "404.html",
  "manifest.json",
  "sw.js",
  "robots.txt",
  "sitemap.xml",
  "_redirects",
  "_headers",
];

const DIRS = ["css", "js", "data", "assets"];

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

for (const file of FILES) {
  if (existsSync(file)) await cp(file, `${OUT}/${file}`);
}

for (const dir of DIRS) {
  if (existsSync(dir)) await cp(dir, `${OUT}/${dir}`, { recursive: true });
}

console.log(`Staged public site in ${OUT}/ (no sources, tools or backups).`);
