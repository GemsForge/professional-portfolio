/**
 * Owner studio menu behaviour for lib/studio-nav.ts markup.
 *
 * The `<details class="studio-menu">` is rendered open so every link works
 * without scripts. Here it is collapsed on narrow screens (≤900px, matching
 * components/studio-nav.css) so page content is visible first, and forced open
 * on wide screens, where its summary is hidden. A width change re-applies the
 * rule; a manual toggle on a phone is kept until the width crosses the breakpoint.
 */
(function () {
  var menu = document.querySelector(".studio-menu");
  if (!menu) return;
  var narrow = window.matchMedia("(max-width: 900px)");
  function apply() { menu.open = !narrow.matches; }
  apply();
  if (narrow.addEventListener) narrow.addEventListener("change", apply);
})();
