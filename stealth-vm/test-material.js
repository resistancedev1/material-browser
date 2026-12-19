const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
const b = window.gBrowser,
  cmd = document.getElementById("Tools:Stealth");
await window.PanelUI.show();
await sleep(600);
const button = document.getElementById("appMenu-stealth");
if (!button || !button.getBoundingClientRect().width)
  throw Error("No Stealth menu item");
window.PanelUI.hide();
const first = b.selectedTab;
const extra = b.addTrustedTab("about:blank");
b.selectedTab = extra;
await sleep(300);
button.doCommand();
async function ready() {
  for (let n = 0; n < 100; n++) {
    const c = b.selectedBrowser.contentDocument?.querySelector("canvas");
    if (c && !c.hidden) {
      await sleep(500);
      return c;
    }
    await sleep(150);
  }
  throw Error(
    "No canvas: " + b.selectedBrowser.contentDocument?.body.innerText,
  );
}
async function checkBlank(canvas, count) {
  const d = canvas.ownerDocument;
  const tabs = d.querySelector("#tabs");
  for (let i = 0; i < 40; i++) {
    if (tabs.length === count && tabs.selectedOptions[0]?.textContent === "New Tab" &&
        !d.querySelector("#url").value && canvas.getBoundingClientRect().width > 0 &&
        d.defaultView.getComputedStyle(canvas).visibility === "hidden") {
      return;
    }
    await sleep(100);
  }
  throw Error("Expected an empty Stealth tab: " + d.body.innerText);
}
let c = await ready();
let r = c.getBoundingClientRect();
const dims = [
  r.width,
  r.height,
  c.ownerDocument.defaultView.innerWidth,
  c.ownerDocument.defaultView.innerHeight,
];
await checkBlank(c, 1);
c.ownerDocument.querySelector('[data-op="new"]').click();
await checkBlank(c, 2);
c.ownerDocument.querySelector('[data-op="close"]').click();
await checkBlank(c, 1);
const session = b.selectedTab;
b.selectedTab = first;
await sleep(400);
cmd.doCommand();
await sleep(400);
let reused = b.selectedTab === session;
b.selectedTab = first;
b.removeTab(session, { animate: false });
await sleep(10);
cmd.doCommand();
c = await ready();
await checkBlank(c, 1);
let errors = Services.console
  .getMessageArray()
  .filter((m) => /stealth|subprocess/i.test(m.message))
  .map((m) => m.message.slice(0, 200))
  .slice(-6);
const result = { reused, dims, errors };
if (
  !reused ||
  errors.length ||
  dims[0] > dims[2] + 1 ||
  dims[1] > dims[3] + 1
) {
  throw Error(JSON.stringify(result));
}
return result;
