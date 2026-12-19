const sleep = ms => new Promise(resolve => window.setTimeout(resolve, ms));
document.getElementById("Tools:Stealth").doCommand();
await sleep(600);
const d = window.gBrowser.selectedBrowser.contentDocument;
const el = selector => d.querySelector(selector);
async function until(check) {
  for (let n = 0; n < 140; n++) {
    if (check()) return;
    await sleep(150);
  }
  throw Error("Stealth timed out: " + d.body.innerText);
}
await until(() => el("#network")?.textContent == "Offline");
const visited = [];
for (const kind of ["socks5", "http", "local"]) {
  const local = kind == "local";
  const name = "proxy";
  el("#connect").click();
  el("#route-" + name).click();
  await until(() => el("#proxy-settings").open);
  if (el("#proxy-port").value != "1080" || el("#proxy-host").value != "127.0.0.1" ||
      el("#proxy-kind").value != "socks5") throw Error("Wrong SOCKS5 defaults");
  el("#proxy-port").value = "TEST_PORT";
  if (!local) {
    el("#proxy-kind").value = kind;
    el("#proxy-host").value = "127.0.0.1";
    el("#proxy-user").value = "u";
    if (kind == "socks5") {
      // The plaintext test server must fail TLS without changing routes.
      el("#proxy-kind").value = "https";
      el("#proxy-password").value = "p";
      el("#proxy-submit").click();
      await until(() => !el("#proxy-submit").disabled &&
        el("#proxy-message").getAttribute("data-l10n-id") == "stealth-proxy-failed");
      el("#proxy-kind").value = kind;
      el("#proxy-password").value = "x";
      el("#proxy-submit").click();
      await until(() => !el("#proxy-submit").disabled && el("#proxy-message").getAttribute("data-l10n-id") == "stealth-proxy-failed");
      if (el("#network").textContent != "Offline") throw Error("Failed auth changed route");
    }
    el("#proxy-password").value = "p";
  }
  el("#proxy-submit").click();
  await until(() => !el("canvas").hidden &&
    el("#route-" + name).getAttribute("aria-checked") == "true");
  if (el("#proxy-password").value) throw Error("Password retained");
  const loader = el("#page-loader");
  let animated = false;
  const observer = new window.MutationObserver(() => { animated = true; });
  observer.observe(loader, { attributes: true, attributeFilter: ["hidden"] });
  el("#url").value = "http://" + kind + ".test";
  el("form").requestSubmit();
  await until(() => el("#tabs").selectedOptions[0]?.textContent == "via " + kind);
  await sleep(350);
  el('[data-op="reload"]').click();
  await sleep(1000);
  observer.disconnect();
  if (animated || !loader.hidden) throw Error("Unexpected page animation");
  visited.push(kind);
  el("#connect").click();
  el("#route-" + name).click();
  await until(() => el("#confirmation").open);
  el("#accept").click();
  await until(() => !el("canvas").hidden && el("#network").textContent == "Offline");
}
return {visited};
