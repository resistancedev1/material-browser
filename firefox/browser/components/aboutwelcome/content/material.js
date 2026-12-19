"use strict";

const logo = document.getElementById("logo");
const needle = document.getElementById("needle");
const actions = document.getElementById("actions");
const start = document.getElementById("start");
const showImport = document.getElementById("import");
const form = document.querySelector("form");
const profile = document.getElementById("profile");
const bookmarks = document.getElementById("bookmarks");
const historyBox = document.getElementById("history");
const copy = document.getElementById("copy");
const message = document.querySelector("p");
let busy = false;

window.addEventListener("pointermove", event => {
  const box = logo.getBoundingClientRect();
  const dx = event.clientX - box.left - box.width / 2;
  const dy = event.clientY - box.top - box.height / 2;
  if (Math.hypot(dx, dy) > 2) {
    needle.style.transform = "rotate(" + (Math.atan2(dy, dx) + Math.PI / 4) + "rad)";
  }
});

function closeImport() {
  form.hidden = true;
  actions.hidden = false;
  start.focus();
}

showImport.addEventListener("click", async () => {
  showImport.disabled = true;
  try {
    const names = await window.AWSendToParent("MATERIAL_PROFILES");
    if (!names.length) {
      document.l10n.setAttributes(message, "material-import-empty");
      return;
    }
    message.removeAttribute("data-l10n-id");
    message.textContent = "";
    profile.replaceChildren(...names.map(name => new Option(name, name)));
    actions.hidden = true;
    form.hidden = false;
    profile.focus();
  } catch {
    document.l10n.setAttributes(message, "material-import-error");
  } finally {
    showImport.disabled = false;
  }
});

form.addEventListener("change", () => {
  copy.disabled = !bookmarks.checked && !historyBox.checked;
});
form.addEventListener("submit", async event => {
  event.preventDefault();
  if (busy || copy.disabled) return;
  busy = true;
  actions.hidden = form.hidden = true;
  document.l10n.setAttributes(message, "material-import-busy");
  try {
    const result = await window.AWSendToParent("MATERIAL_IMPORT", {
      name: profile.value,
      bookmarks: bookmarks.checked,
      history: historyBox.checked,
    });
    if (!result) throw new Error("Import failed");
    document.l10n.setAttributes(message, "material-import-result", result);
    showImport.hidden = true;
  } catch {
    document.l10n.setAttributes(message, "material-import-error");
  } finally {
    busy = false;
    closeImport();
  }
});

document.getElementById("back").addEventListener("click", closeImport);
start.addEventListener("click", () => window.AWFinish());
window.addEventListener("keydown", event => {
  if (event.key == "Escape" && !busy) {
    if (form.hidden) window.AWFinish();
    else closeImport();
  }
});
