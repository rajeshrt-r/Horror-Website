// theme-boot.js - synchronous theme bootstrap.
// Runs in <head> before first paint so the correct theme is applied without
// a flash. Kept as a classic (non-module) script; it must stay tiny and must
// not depend on any other module. CSP allows it via script-src 'self'.
(function () {
  try {
    var theme = localStorage.getItem("rks_theme_v1");
    var light = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches;
    var isLight = theme === '"light"' || theme === "light" || (theme === null && light);
    if (isLight) document.documentElement.classList.add("light");
  } catch (e) {}
})();
