const sleep = ms => new Promise(resolve => window.setTimeout(resolve, ms));
document.getElementById("Tools:Stealth").doCommand();
await sleep(600);
const d = window.gBrowser.selectedBrowser.contentDocument;
const el = selector => d.querySelector(selector);
async function until(check) {
  for (let i = 0; i < 80; i++) {
    if (check()) return;
    await sleep(150);
  }
  throw Error("Profile timeout " + d.body.innerText);
}
async function inspect(saved) {
  await until(() => !el("canvas").hidden && el("#storage").max > 1);
  el("#tools").click();
  await until(() => el("#snapshot-info").textContent.startsWith(
    saved ? "Snapshot saved" : "No snapshot"));
  for (const action of ["discard", "restore"]) {
    if (el('[data-action="' + action + '"]').disabled == saved) {
      throw Error("Wrong availability " + action);
    }
  }
  return el("#snapshot-info").textContent;
}
async function apply(action) {
  el('[data-action="' + action + '"]').click();
  await until(() => el("#confirmation").open);
  el("#accept").click();
  await until(() => el("canvas").hidden);
}
await inspect(false);
await apply("snapshot");
const snapshot = await inspect(true);
el('[data-action="discard"]').click();
el("#cancel").click();
if (!el("dialog").open || el("#confirmation").open) throw Error("Cancel failed");
await apply("discard");
const after = await inspect(false);
return { snapshot, after, space: el("#usage").textContent };
