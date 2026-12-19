const sleep = ms => new Promise(resolve => window.setTimeout(resolve, ms));
document.getElementById("Tools:Stealth").doCommand();
await sleep(600);
const d = window.gBrowser.selectedBrowser.contentDocument;
const el = selector => d.querySelector(selector);
async function until(check) {
  for (let n = 0; n < 80; n++) {
    if (check()) return;
    await sleep(175);
  }
  throw Error("Stealth timed out: " + d.body.innerText);
}
async function toggle(expected) {
  await until(() => !el("#connect").disabled);
  el("#connect").click();
  await until(() => el("#connections").matches(":popover-open"));
  el("#route-mac").click();
  await until(() => el("#confirmation").open);
  el("#accept").click();
  await until(() => !el("canvas").hidden && el("#network").textContent == expected &&
    el("#route-mac").getAttribute("aria-checked") === String(expected === "Via Mac"));
}
await until(() => el("#network")?.textContent == "Offline");
el("#connect").click();
await until(() => el("#connections").matches(":popover-open"));
const routes = [...d.querySelectorAll('#connections [role="switch"]')];
if (routes.length !== 3 || routes.some(route => route.disabled)) {
  throw Error("Unexpected connection options");
}
el("#route-mac").click();
await until(() => el("#confirmation").open);
el("#cancel").click();
if (el("#route-mac").getAttribute("aria-checked") !== "false") {
  throw Error("Connection changed on cancel");
}
await toggle("Via Mac");
const visited = [];
for (const [site,title] of [["example.com","Example Domain"],["alpinelinux.org","index | Alpine Linux"]]) {
  if (visited.length) {
    el('[data-op="new"]').click();
    await until(() => el("#tabs").length == 2);
  }
  el("#url").value = site;
  el("form").requestSubmit();
  await until(() => el("#tabs").selectedOptions[0]?.textContent == title);
  visited.push([el("#url").value, title]);
}
await toggle("Offline");
await until(() => !el("#resume").hidden && el("#resume").disabled);
await toggle("Via Mac");
await until(() => !el("#resume").disabled && el("#tabs").length == 1);
el("#resume").click();
await until(() => el("#tabs").length == 2 &&
  visited.every(([, title], i) => el("#tabs").options[i].textContent == title));
if (el("#tabs").selectedIndex != 1) throw Error("Wrong active tab");
await toggle("Offline");
return {visited, restored: true, network: el("#network").textContent};
