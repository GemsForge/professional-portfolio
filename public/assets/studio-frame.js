/**
 * The Menu drawer of the static studio frame (`renderStudioFrame` in lib/studio-nav.ts), used by
 * Manage Project Assets. It does what `AppShell` in @gemsforge/ui does on the React pages (#539),
 * so the phone menu behaves the same everywhere: the Menu button opens the drawer and moves focus
 * to its close button; Esc and the close button return focus to Menu; a link, the scrim, or
 * tabbing out of the drawer also closes it.
 */
(function () {
  var shell = document.querySelector(".gf-shell--sections");
  if (!shell) return;
  var menu = shell.querySelector(".gf-shell__menu");
  var nav = shell.querySelector(".gf-shell__nav");
  var closeButton = shell.querySelector(".gf-shell__close");
  var scrim = null;

  function isOpen() { return shell.dataset.menu === "open"; }
  function open() {
    shell.dataset.menu = "open";
    menu.setAttribute("aria-expanded", "true");
    scrim = document.createElement("div");
    scrim.className = "gf-shell__scrim";
    scrim.setAttribute("aria-hidden", "true");
    scrim.addEventListener("click", function () { close(false); });
    shell.insertBefore(scrim, nav);
    closeButton.focus();
  }
  function close(returnFocus) {
    if (!isOpen()) return;
    // Before the drawer hides, so the browser never drops focus to the page body.
    if (returnFocus) menu.focus();
    shell.dataset.menu = "closed";
    menu.setAttribute("aria-expanded", "false");
    if (scrim) scrim.remove();
    scrim = null;
  }

  menu.addEventListener("click", function () { if (isOpen()) close(false); else open(); });
  closeButton.addEventListener("click", function () { close(true); });
  nav.addEventListener("click", function (event) { if (event.target.closest("a")) close(false); });
  nav.addEventListener("keydown", function (event) {
    if (event.key !== "Escape" || !isOpen()) return;
    event.preventDefault();
    close(true);
  });
  nav.addEventListener("focusout", function (event) { if (!nav.contains(event.relatedTarget)) close(false); });
})();
