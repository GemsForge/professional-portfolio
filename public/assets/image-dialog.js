/**
 * Shared image dialog (#290). A button with data-image-dialog-trigger and
 * aria-controls="<dialog id>" opens that <dialog class="image-dialog">, filling
 * its [data-image-dialog-title] and [data-image-dialog-preview] from the
 * trigger's data-image-title, data-image-src and data-image-alt. showModal()
 * makes the rest of the page inert (focus stays in the dialog) and Escape
 * closes it; the [data-image-dialog-close] button or a click on the backdrop
 * also closes it, and focus returns to the button that opened it.
 * (architecture-diagram.js and creator-profile.js drive their own image
 * dialogs with the same look.)
 */
const openers = new WeakMap();

/** Wires close, backdrop click and focus return once per dialog. */
const bindDialog = (dialog) => {
  if (openers.has(dialog)) return;
  openers.set(dialog, null);
  dialog.querySelector("[data-image-dialog-close]")?.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", () => {
    const opener = openers.get(dialog);
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
  });
};

document.querySelectorAll("[data-image-dialog-trigger]").forEach((trigger) => {
  if (!(trigger instanceof HTMLButtonElement)) return;
  trigger.addEventListener("click", () => {
    const dialog = document.getElementById(trigger.getAttribute("aria-controls") ?? "");
    const source = trigger.dataset.imageSrc;
    if (!(dialog instanceof HTMLDialogElement) || !source) return;
    bindDialog(dialog);
    const title = dialog.querySelector("[data-image-dialog-title]");
    const preview = dialog.querySelector("[data-image-dialog-preview]");
    if (title instanceof HTMLElement && trigger.dataset.imageTitle) title.textContent = trigger.dataset.imageTitle;
    if (preview instanceof HTMLImageElement) {
      preview.src = source;
      preview.alt = trigger.dataset.imageAlt ?? "";
    }
    openers.set(dialog, trigger);
    dialog.showModal();
  });
});
