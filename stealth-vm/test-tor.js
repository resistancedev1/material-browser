const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
document.getElementById("Tools:Stealth").doCommand();
await sleep(600);
const d = window.gBrowser.selectedBrowser.contentDocument;
const el = (selector) => d.querySelector(selector);
async function until(check) {
  for (let n = 0; n < 1150; n++) {
    if (check()) return;
    await sleep(175);
  }
  throw Error("Stealth timed out: " + d.body.innerText);
}
await until(() => el("#network")?.textContent == "Offline");
const onion = "2gzyxa5ihm7nsggfxnu52rck2vv4rvmdlkiu3zzui5du4xyclen53wid.onion";
el("#url").value = onion;
el("form").requestSubmit();
if (el("#notice").getAttribute("data-l10n-id") !== "stealth-onion-tor") {
  throw Error("Missing Tor-only notice");
}
el("#connect").click();
el("#route-tor").click();
await until(() => el("#tor-settings").open);
const method = el("#transport");
function choose(value) {
  method.value = value;
  method.dispatchEvent(new d.defaultView.Event("change"));
}
choose("obfs4");
el("#bridge").value = "obfs4 invalid";
el("#tor-settings form").requestSubmit();
if (el("#bridge-error").hidden || !el("#tor-settings").open)
  throw Error("Invalid bridge accepted");
if (Services.prefs.getBoolPref("stealth.test.obfs4", false)) {
  const resources = Services.dirsvc.get("XREExeF", Ci.nsIFile).parent.parent
    .path;
  const config = await IOUtils.readJSON(
    PathUtils.join(
      resources,
      "Resources",
      "Material Stealth.app",
      "Contents",
      "Resources",
      "Tor",
      "tor",
      "pluggable_transports",
      "pt_config.json",
    ),
  );
  el("#bridge").value = "Bridge " + config.bridges.obfs4[0];
} else {
  choose("snowflake");
}
el("#tor-settings form").requestSubmit();
await until(
  () =>
    (!el("#connect").disabled && !el("canvas").hidden) ||
    !el("section button").hidden,
);
if (
  el("#route-tor").getAttribute("aria-checked") !== "true" ||
  el("#route-mac").getAttribute("aria-checked") !== "false"
) {
  throw Error("Tor not active: " + d.body.innerText);
}
el("#url").value = "https://check.torproject.org/";
el("form").requestSubmit();
await until(() =>
  /Congratulations|Sorry/i.test(el("#tabs").selectedOptions[0]?.textContent),
);
const title = el("#tabs").selectedOptions[0].textContent;
if (!title.includes("Congratulations")) throw Error(title);
el("#url").value = "bad.onion";
el("form").requestSubmit();
if (el("#notice").getAttribute("data-l10n-id") !== "stealth-onion-invalid") {
  throw Error("Invalid onion address accepted");
}
el("#url").value = onion;
el("form").requestSubmit();
for (let i = 0; i < 100; i++) {
  await sleep(1000);
  if (
    el("#url").value.includes(onion) &&
    /Tor Project/i.test(el("#tabs").selectedOptions[0]?.textContent)
  )
    break;
}
const onionTitle = el("#tabs").selectedOptions[0]?.textContent;
if (!el("#url").value.includes(onion) || !/Tor Project/i.test(onionTitle)) {
  throw Error("Onion failed: " + el("#url").value + " " + onionTitle);
}
el("#connect").click();
el("#route-tor").click();
await until(() => el("#confirmation").open);
el("#accept").click();
await until(
  () => el("#network").textContent === "Offline" && !el("canvas").hidden,
);
return { title, onionTitle, network: el("#network").textContent };
