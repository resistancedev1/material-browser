const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
document.getElementById("Tools:Stealth").doCommand();
await sleep(600);
const d = window.gBrowser.selectedBrowser.contentDocument;
const el = (selector) => d.querySelector(selector);
async function until(check) {
  for (let n = 0; n < 140; n++) {
    if (check()) return;
    await sleep(175);
  }
  throw Error("Stealth timed out: " + d.body.innerText);
}
await until(() => el("#network")?.textContent == "Offline");
el("#requests").click();
await until(() => !el("#request-panel").hidden);
const panel = el("#request-panel");
const canvas = el("canvas");
if (
  canvas.getBoundingClientRect().right >
  panel.getBoundingClientRect().left + 1
)
  throw Error("Panel overlap");
el("#local-editor").open = true;
el("#local-path").value = "/search?q=test";
el("#local-form").requestSubmit();
await until(() => el("#request-rows button"));
el("#request-rows button").click();
if (el("#local-path").value !== "/search") throw Error("Query logged");
el("#local-method").value = "POST";
el("#local-method").dispatchEvent(new d.defaultView.Event("change"));
el("#local-path").value = "/echo?lang=ru";
el("#local-body").value = "Привет!";
el("#local-form").requestSubmit();
await until(() => el("#local-reply").textContent.includes("Привет!"));
const reply = el("#local-reply").textContent;
await until(() => d.querySelectorAll("#request-rows button").length === 2);
for (const method of ["GET", "POST"]) {
  el('[data-filter="' + method + '"]').click();
  if (
    d.querySelectorAll("#request-rows button").length !== 1 ||
    el("#request-rows b").textContent !== method
  )
    throw Error("Incorrect filter");
}
el('[data-filter=""]').click();
el("#tools").click();
await until(() => el("dialog").open);
if (el("dialog textarea").value) throw Error("Shared text");
el("#done").click();
el("#clear-requests").click();
await until(() => !el("#local-editor").open && !el("#request-rows button"));
el("#open-test").click();
el("#test-value").value = "initial";
el('#test-submit [value="POST"]').click();
await until(() => el("#local-body").value === "initial");
await sleep(1750);
if (el("#request-rows button")) throw Error("Sent before review");
el("#local-path").value = "/edited";
el("#local-body").value = "changed";
el("#local-send").click();
await until(() => el("#test-result").textContent.includes("changed"));
await until(() => el("#request-rows button"));
if (el("#request-rows span").textContent !== "/edited")
  throw Error("Wrong target");
el('#test-submit [value="GET"]').click();
if (el("#local-path").value !== "/search?q=initial")
  throw Error("GET not paused");
el("#local-cancel").click();
await sleep(1750);
if (d.querySelectorAll("#request-rows button").length !== 1)
  throw Error("Drop sent GET");
el('#test-submit [value="GET"]').click();
el("#local-path").value = "/search?q=changed";
el("#local-send").click();
await until(() => el("#test-result").textContent.includes("q=changed"));
await until(() => d.querySelectorAll("#request-rows button").length === 2);
el("#close-requests").click();
return { reply, closed: panel.hidden };
