"use strict";

const { Subprocess } = ChromeUtils.importESModule(
  "resource://gre/modules/Subprocess.sys.mjs"
);
const { PrivateBrowsingUtils } = ChromeUtils.importESModule(
  "resource://gre/modules/PrivateBrowsingUtils.sys.mjs"
);
const canvas = document.querySelector("canvas");
const context = canvas.getContext("2d", { alpha: false });
const statusPanel = document.querySelector("section");
const retry = statusPanel.querySelector("button");
const toolbar = document.querySelector("header");
const dialog = document.querySelector("dialog");
const confirmation = document.getElementById("confirmation");
const connections = document.getElementById("connections");
const macSwitch = document.getElementById("route-mac");
const tabs = document.getElementById("tabs");
const address = document.getElementById("url");
const files = document.getElementById("files");
const clipboard = dialog.querySelector("textarea");
const dir = PathUtils.join(PathUtils.profileDir, "stealth");
const disk = PathUtils.join(dir, "profile.raw");
const command = PathUtils.join(
  Services.dirsvc.get("XREExeF", Ci.nsIFile).parent.parent.path,
  "Resources",
  "Material Stealth.app",
  "Contents",
  "MacOS",
  "Stealth"
);
let queue = Promise.resolve();
let polling;
let route = "offline";
let leaving = false;
let lastTabs;
let transferring = false;
const rows = 16;
const bandSize = canvas.width * rows * 4 + 1;
const bands = canvas.height / rows;
let child;
let stopped = false;
let timer;
let reading = false;

const startupLoader = document.getElementById("startup-loader");
const pageLoader = document.getElementById("page-loader");
const fileLoader = document.getElementById("file-loader");
let activityFrames = false;
let downloading = false;

const shapes = [
  "M50 14 C67 -6 99 10 86 39 C112 50 96 87 69 81 C63 107 25 101 26 75 C-3 80 -6 42 17 35 C7 9 37 -5 50 14Z",
  "M37 13 Q50 -5 63 13 L94 68 Q105 91 79 91 H21 Q-5 91 6 68Z",
  "M50 1 Q58 1 61 19 Q82 4 87 15 Q93 22 80 38 Q99 40 99 50 Q99 60 80 62 Q95 80 86 86 Q80 95 62 80 Q60 99 50 99 Q40 99 38 80 Q20 95 14 86 Q5 80 20 62 Q1 60 1 50 Q1 40 20 38 Q5 20 14 14 Q20 5 38 20 Q40 1 50 1Z M50 38 A12 12 0 1 0 50 62 A12 12 0 1 0 50 38Z",
  "M50 2 C65 2 98 35 98 50 S65 98 50 98 S2 65 2 50 S35 2 50 2Z",
  "M50 18 C76 -20 120 24 82 50 C120 76 76 120 50 82 C24 120 -20 76 18 50 C-20 24 24 -20 50 18Z",
  "M42 5 Q50 -1 58 5 L90 24 Q96 28 96 36 V64 Q96 72 90 76 L58 95 Q50 101 42 95 L10 76 Q4 72 4 64 V36 Q4 28 10 24Z M50 30 A20 20 0 1 0 50 70 A20 20 0 1 0 50 30Z",
];

for (const loader of document.querySelectorAll(".shape-loader")) {
  const template = document.getElementById("shape-template");
  const rail = template.content.firstElementChild.cloneNode(true);
  const path = rail.querySelector("path");
  let index = 0;
  path.setAttribute("d", shapes[index]);
  rail.addEventListener("animationiteration", event => {
    if (event.animationName == "stealth-roll") {
      index = (index + 1) % shapes.length;
      path.setAttribute("d", shapes[index]);
      rail.dataset.shape = index;
    }
  });
  loader.append(rail);
}

function updateLoaders() {
  pageLoader.hidden = !transferring && !downloading;
  fileLoader.hidden = pageLoader.hidden;
}

const torSwitch = document.getElementById("route-tor");
const torSettings = document.getElementById("tor-settings");
const transport = document.getElementById("transport");
const bridge = document.getElementById("bridge");
const bridgeError = document.getElementById("bridge-error");
const torStop = document.getElementById("tor-stop");
let tor;
let torSocket;
let cancelled = false;

function parseBridge(value) {
  const line = value.trim().replace(/^Bridge +/i, "");
  const match =
    /^obfs4 +(\[[0-9a-f:]+\]|\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5}) +[0-9a-f]{40} +cert=[A-Za-z0-9+/]{70}={0,2} +iat-mode=[012]$/i.exec(
      line
    );
  if (!match || !Number(match[2]) || Number(match[2]) > 65535) {
    return null;
  }
  try {
    if (new URL("http://" + match[1]).hostname != match[1].toLowerCase()) {
      return null;
    }
  } catch {
    return null;
  }
  return line;
}

function stopTor() {
  const proc = tor;
  tor = null;
  torSocket = null;
  proc?.kill(5000);
}

async function startTor(customBridge) {
  const workdir = PathUtils.join(
    PathUtils.parent(PathUtils.parent(command)),
    "Resources",
    "Tor",
    "tor"
  );
  const method = customBridge ? "obfs4" : "snowflake";
  const config = await IOUtils.readJSON(
    PathUtils.join(workdir, "pluggable_transports", "pt_config.json")
  );
  const lines = customBridge ? [customBridge] : config.bridges.snowflake;
  const id = crypto.randomUUID().toUpperCase();
  torSocket = PathUtils.join("/private/tmp", "material-" + id, "socks");
  const proc = await Subprocess.call({
    command,
    arguments: ["--tor-client", id, String(Services.appinfo.processID)],
  });
  tor = proc;
  proc.wait().then(() => {
    if (tor == proc && !stopped) {
      failed(new Error("Tor stopped"));
    }
  });
  if (leaving || cancelled) {
    stopTor();
    throw new Error("Cancelled");
  }
  const timeout = setTimeout(() => proc.kill(5000), 180000);
  try {
    await proc.stdin.write(
      [
        "UseBridges 1",
        "SafeSocks 1",
        "ClientTransportPlugin " +
          method +
          " exec ./pluggable_transports/lyrebird",
        ...lines.map(line => "Bridge " + line),
        "",
      ].join("\n")
    );
    await proc.stdin.close();
    let pending = "";
    while (true) {
      const chunk = await proc.stdout.readString();
      if (!chunk) {
        throw new Error("Tor stopped");
      }
      const messages = (pending + chunk).split("\n");
      pending = messages.pop();
      for (const message of messages) {
        const progress = message.match(/\[notice\] Bootstrapped (\d+)%/);
        if (!progress) {
          continue;
        }
        const percent = Number(progress[1]);
        if (
          percent == 100 &&
          tor == proc &&
          !cancelled &&
          proc.exitCode == null
        ) {
          drainTor(proc).catch(() => {});
          return;
        }
        document.l10n.setAttributes(
          statusPanel.querySelector("p"),
          "stealth-tor-progress",
          { percent }
        );
      }
    }
  } finally {
    clearTimeout(timeout);
  }
}

async function drainTor(proc) {
  while (await proc.stdout.readString()) {
    // Drain notices without recording bridge addresses.
  }
}

torStop.onclick = () => {
  cancelled = true;
  stopTor();
};
torSwitch.onclick = () => {
  connections.hidePopover();
  if (tor) {
    confirmAction("disconnect");
  } else {
    torSettings.showModal();
  }
};
transport.onchange = () => {
  const custom = transport.value == "obfs4";
  bridge.hidden = bridge.disabled = !custom;
  document.getElementById("bridge-label").hidden = !custom;
  bridgeError.hidden = true;
  bridge.value = "";
  if (custom) {
    bridge.focus();
  }
};
document.getElementById("tor-cancel").onclick = () => torSettings.close();
torSettings.onclose = () => {
  bridge.value = "";
  bridgeError.hidden = true;
};
torSettings.querySelector("form").onsubmit = event => {
  event.preventDefault();
  const custom = transport.value == "obfs4";
  const line = custom && parseBridge(bridge.value);
  if (custom && !line) {
    bridgeError.hidden = false;
    bridge.focus();
    return;
  }
  torSettings.close();
  restart("tor", line);
};

const proxySettings = document.getElementById("proxy-settings");
const proxyKind = document.getElementById("proxy-kind");
const proxyHost = document.getElementById("proxy-host");
const proxyPort = document.getElementById("proxy-port");
const proxyUser = document.getElementById("proxy-user");
const proxyPassword = document.getElementById("proxy-password");
const proxyMessage = document.getElementById("proxy-message");
const proxySubmit = document.getElementById("proxy-submit");
let checking;
let checkVersion = 0;

function resetCheck() {
  checkVersion++;
  checking?.kill();
  checking = null;
  proxySubmit.disabled = false;
  proxyMessage.hidden = true;
}

proxySettings.addEventListener("input", resetCheck);

function showProxyMessage(id) {
  proxyMessage.hidden = false;
  document.l10n.setAttributes(proxyMessage, "stealth-" + id);
}

proxyKind.onchange = () => {
  document.getElementById("proxy-warning").hidden = proxyKind.value == "https";
};

document.getElementById("route-proxy").onclick = () => {
  connections.hidePopover();
  if (route == "proxy") {
    confirmAction("disconnect");
    return;
  }
  proxyKind.value = "socks5";
  proxyHost.value = "127.0.0.1";
  proxyPort.value = "1080";
  proxyKind.onchange();
  proxyMessage.hidden = true;
  proxySettings.showModal();
  proxySubmit.focus();
};

document.getElementById("proxy-cancel").onclick = () => proxySettings.close();
proxySettings.onclose = () => {
  resetCheck();
  proxyUser.value = proxyPassword.value = "";
};

proxySettings.querySelector("form").onsubmit = async event => {
  event.preventDefault();
  if (proxySubmit.disabled || transferring || stopped) {
    return;
  }
  const kind = proxyKind.value;
  const username = proxyUser.value;
  const password = proxyPassword.value;
  let host;
  try {
    const input = proxyHost.value.trim();
    if (
      !input ||
      /[\\/?#@%\s]/.test(input) ||
      (input.includes(":") && !input.endsWith("]"))
    ) {
      throw new Error();
    }
    host = new URL("https://" + input).hostname.replace(/^\[|\]$/g, "");
    if (
      !/^[a-z0-9.:-]{1,253}$/.test(host) ||
      Boolean(username) != Boolean(password) ||
      username.includes(":") ||
      [username, password].some(v => new TextEncoder().encode(v).length > 255)
    ) {
      throw new Error();
    }
  } catch {
    showProxyMessage("proxy-invalid");
    return;
  }
  const config =
    JSON.stringify({
      kind,
      host,
      port: proxyPort.valueAsNumber,
      username,
      password,
    }) + "\n";
  proxySubmit.disabled = true;
  showProxyMessage("proxy-checking");
  const version = ++checkVersion;
  let proc;
  try {
    proc = await Subprocess.call({ command, arguments: ["--check-proxy"] });
    if (version != checkVersion || !proxySettings.open || stopped) {
      proc.kill();
      return;
    }
    checking = proc;
    await proc.stdin.write(config);
    await proc.stdin.close();
    const { exitCode } = await proc.wait();
    if (checking != proc || !proxySettings.open || stopped) {
      return;
    }
    checking = null;
    if (exitCode) {
      showProxyMessage("proxy-failed");
      return;
    }
    proxySettings.close();
    restart("proxy", config);
  } catch {
    if (version == checkVersion) {
      showProxyMessage("proxy-failed");
    }
  } finally {
    if (version == checkVersion) {
      checking = null;
      proxySubmit.disabled = false;
    }
  }
};

function stopSession() {
  proxySettings.close();
  hideRequests();
  stopTor();
  stopped = true;
  activityFrames = false;
  downloading = false;
  pageLoader.hidden = fileLoader.hidden = true;
  clearTimeout(timer);
  clearTimeout(polling);
  child?.stdout.close().catch(() => {});
  child?.stdin.close().catch(() => {});
}

function failed(error) {
  if (!stopped) {
    const lostTor = Boolean(tor);
    console.error("Stealth", error);
    stopSession();
    toolbar.hidden = true;
    torSettings.close();
    connections.hidePopover();
    confirmation.close();
    dialog.close();
    canvas.hidden = true;
    statusPanel.hidden = false;
    document.l10n.setAttributes(
      statusPanel.querySelector("p"),
      lostTor ? "stealth-tor-lost" : "stealth-unavailable"
    );
    startupLoader.hidden = true;
    retry.hidden = false;
  }
}

function send(message) {
  if (child && !stopped) {
    child.stdin.write(message + "\n").catch(failed);
  }
}

async function frame() {
  if (stopped || document.hidden || reading) {
    return;
  }
  reading = true;
  try {
    const withStatus = activityFrames;
    const buffer = await exchange(
      withStatus ? "frame status\n" : "frame\n",
      bandSize * bands + Number(withStatus)
    );
    if (stopped) {
      return;
    }
    const length = buffer.byteLength - Number(withStatus);
    if (withStatus) {
      const flags = new Uint8Array(buffer, length, 1)[0];
      // Ignore the page-loading flag. Only downloads and transfers animate here.
      const activeDownload = Boolean(flags & 2);
      if (activeDownload != downloading) {
        downloading = activeDownload;
        updateLoaders();
      }
    }
    if (
      length > bandSize * bands ||
      length % bandSize ||
      (canvas.hidden && length != bandSize * bands)
    ) {
      throw new Error("Invalid Stealth frame");
    }
    if (length) {
      const data = new Uint8Array(buffer);
      for (let offset = 0; offset < length; offset += bandSize) {
        const index = data[offset];
        if (index >= bands) {
          throw new Error("Invalid Stealth row");
        }
        const rgba = new Uint8ClampedArray(buffer, offset + 1, bandSize - 1);
        context.putImageData(
          new ImageData(rgba, canvas.width, rows),
          0,
          index * rows
        );
      }
      if (canvas.hidden) {
        toolbar.hidden = false;
        statusPanel.hidden = true;
        canvas.hidden = false;
        canvas.classList.add("blank");
        address.value = "";
        address.focus();
        poll();
      }
    }
    if (!stopped && !document.hidden) {
      timer = setTimeout(frame, 67);
    }
  } catch (error) {
    failed(error);
  } finally {
    reading = false;
  }
}

async function start(proxyConfig) {
  if (window.top != window || !document.nodePrincipal.isSystemPrincipal) {
    return;
  }
  if (PrivateBrowsingUtils.isContentWindowPrivate(window)) {
    startupLoader.hidden = true;
    document.l10n.setAttributes(
      statusPanel.querySelector("p"),
      "stealth-private"
    );
    return;
  }
  await IOUtils.makeDirectory(dir, { permissions: 0o700 });
  if (stopped) {
    return;
  }
  let args = [disk, "--tab"];
  if (route == "tor") {
    if (!tor || !torSocket) {
      throw new Error("Missing Tor connection");
    }
    args = [disk, "--tab-tor", torSocket];
  } else if (route == "proxy") {
    if (!proxyConfig) {
      throw new Error("Missing proxy settings");
    }
    args[1] = "--tab-proxy";
  } else if (route == "mac") {
    args[1] = "--tab-online";
  }
  child = await Subprocess.call({
    command,
    arguments: args,
  });
  if (stopped) {
    stopSession();
    return;
  }
  if (proxyConfig) {
    await child.stdin.write(proxyConfig);
  }
  const current = child;
  child.wait().then(() => {
    if (child == current) {
      failed(new Error("Stealth exited"));
    }
  }, failed);
  frame();
}

function move(event) {
  const x = Math.floor((event.offsetX * canvas.width) / canvas.clientWidth);
  const y = Math.floor((event.offsetY * canvas.height) / canvas.clientHeight);
  send("move " + x + " " + y);
}

canvas.addEventListener("pointermove", move);
for (const type of ["pointerdown", "pointerup"]) {
  canvas.addEventListener(type, event => {
    if (event.button > 2) {
      return;
    }
    const down = type == "pointerdown";
    if (down) {
      canvas.focus();
      canvas.setPointerCapture(event.pointerId);
    }
    move(event);
    send("button " + (event.button + 1) + " " + Number(down));
  });
}
canvas.addEventListener("contextmenu", event => event.preventDefault());
canvas.addEventListener(
  "wheel",
  event => {
    event.preventDefault();
    const button = event.deltaY < 0 ? 4 : 5;
    send("button " + button + " 1\nbutton " + button + " 0");
  },
  { passive: false }
);
for (const type of ["keydown", "keyup"]) {
  canvas.addEventListener(type, event => {
    if (
      event.metaKey ||
      event.code == "Tab" ||
      !/^[A-Za-z0-9]+$/.test(event.code)
    ) {
      return;
    }
    event.preventDefault();
    send("key " + event.code + " " + Number(type == "keydown"));
  });
}
canvas.addEventListener("pointercancel", () => send("reset"));
canvas.addEventListener("blur", () => send("reset"));
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    send("reset");
  } else if (child) {
    clearTimeout(timer);
    frame();
  }
});
retry.addEventListener("click", () => location.reload());
window.addEventListener(
  "pagehide",
  () => {
    leaving = true;
    stopSession();
  },
  { once: true }
);

function exchange(message, limit) {
  const proc = child;
  const task = queue.then(async () => {
    if (stopped || child != proc) {
      throw new Error("Session closed");
    }
    await proc.stdin.write(message);
    const size = await proc.stdout.readUint32();
    if (size > limit) {
      throw new Error("Oversized response");
    }
    return size ? proc.stdout.read(size) : new ArrayBuffer(0);
  });
  queue = task.catch(error => {
    if (child == proc) {
      failed(error);
    }
  });
  return task;
}

async function rpc(op, fields = {}) {
  const data = JSON.stringify({ op, ...fields });
  const size = new TextEncoder().encode(data).length;
  if (size > 262144) {
    throw new Error("Oversized request");
  }
  const bytes = await exchange("rpc " + size + "\n" + data, 262144);
  const result = JSON.parse(new TextDecoder().decode(bytes));
  if (result.error || result.value === false) {
    throw new Error("Guest refused " + op);
  }
  return result.value;
}

function notify(id) {
  const output = document.getElementById(dialog.open ? "result" : "notice");
  if (id) {
    document.l10n.setAttributes(output, "stealth-" + id);
  } else {
    output.removeAttribute("data-l10n-id");
    output.textContent = "";
  }
}

async function refresh() {
  const state = await rpc("state");
  if (stopped) {
    return;
  }
  activityFrames = Boolean(state.activityFrames);
  const key = JSON.stringify(state.tabs);
  if (key != lastTabs) {
    tabs.replaceChildren(
      ...state.tabs.map(tab => new Option(tab.title || tab.url, tab.id))
    );
    lastTabs = key;
  }
  if (requestTab != state.active && !requestPanel.hidden) {
    requestVersion++;
    requests = [];
    drawRequests();
    showTestPage(false);
  }
  requestTab = state.active;
  tabs.value = state.active;
  const active = state.tabs.find(tab => tab.id == state.active);
  const blank = active?.url == "file:///run/blank.html";
  canvas.classList.toggle("blank", blank);
  if (document.activeElement != address && active) {
    address.value = blank ? "" : active.url;
  }
  document.querySelector('[data-op="close"]').disabled = state.tabs.length < 2;
  const currentRoute = state.online ? route : "offline";
  document.l10n.setAttributes(
    document.getElementById("network"),
    state.online ? "stealth-route-" + route : "stealth-offline"
  );
  for (const name of ["tor", "proxy", "mac"]) {
    const activeRoute = currentRoute == name;
    document
      .getElementById("route-" + name)
      .setAttribute("aria-checked", String(activeRoute));
    document.l10n.setAttributes(
      document.getElementById(name + "-status"),
      activeRoute ? "stealth-route-active" : "stealth-offline"
    );
  }
  document.getElementById("connect").disabled = false;
  const { cpu, memory, free, capacity, saved } = state;
  const resume = document.getElementById("resume");
  resume.hidden = !saved;
  resume.disabled = !state.online;
  if (saved) {
    document.l10n.setAttributes(
      resume,
      state.online ? "stealth-resume" : "stealth-saved",
      { saved }
    );
  }
  document.getElementById("session-error").hidden = !state.saveFailed;
  const storage = document.getElementById("storage");
  storage.max = capacity;
  storage.value = capacity - free;
  document.l10n.setAttributes(
    document.getElementById("usage"),
    "stealth-usage",
    { capacity, free }
  );
  document.l10n.setAttributes(
    document.getElementById("metrics"),
    "stealth-metrics",
    { cpu, memory }
  );
}

async function poll() {
  if (!document.hidden && !stopped) {
    try {
      await refresh();
      if (!requestPanel.hidden && !stopped) {
        await updateRequests();
      }
    } catch {
      if (!stopped) {
        notify("error");
      }
    }
  }
  if (!stopped) {
    polling = setTimeout(poll, 1500);
  }
}

async function navigate(op, fields) {
  if (!testPage.hidden) {
    showTestPage(false);
  }
  notify();
  try {
    await rpc(op, fields);
    address.blur();
    await refresh();
    if (canvas.classList.contains("blank")) {
      if (op == "new" || op == "home") {
        address.focus();
      }
    } else {
      canvas.focus();
    }
  } catch {
    notify("error");
  }
}

for (const button of document.querySelectorAll("[data-op]")) {
  button.onclick = () => navigate(button.dataset.op);
}
tabs.onchange = () => navigate("activate", { id: tabs.value });
document.querySelector("form").onsubmit = event => {
  event.preventDefault();
  try {
    const value = address.value.trim();
    const explicit = /^https?:\/\//i.test(value);
    if (
      !explicit &&
      /^[a-z][a-z0-9+.-]*:/i.test(value) &&
      !/^[^/:]+:\d+(?:\/|$)/.test(value)
    ) {
      throw new Error("Invalid scheme");
    }
    const url = new URL(explicit ? value : "https://" + value);
    if (url.hostname.endsWith(".onion")) {
      if (route != "tor") {
        notify("onion-tor");
        return;
      }
      if (!/(?:^|\.)[a-z2-7]{56}\.onion$/.test(url.hostname)) {
        notify("onion-invalid");
        return;
      }
      if (!explicit && !/^[^/?#]+:443(?:[/?#]|$)/.test(value)) {
        url.protocol = "http:";
      }
    }
    if (route == "offline") {
      notify("enable-network");
      return;
    }
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password
    ) {
      throw new Error("Invalid URL");
    }
    navigate("navigate", { url: url.href });
  } catch {
    notify("error");
  }
};

function confirmAction(action, filename = "") {
  if (transferring || stopped || confirmation.open) {
    return;
  }
  document.l10n.setAttributes(
    document.getElementById("question"),
    "stealth-confirm-" + action
  );
  document.getElementById("filename").textContent = filename;
  const accept = document.getElementById("accept");
  document.l10n.setAttributes(accept, "stealth-" + action);
  accept.onclick = () => {
    confirmation.close();
    if (action == "delete") {
      transfer(async () => {
        await rpc("delete", { name: filename });
        await listFiles();
        await refresh();
        return true;
      });
    } else {
      restart(action);
    }
  };
  confirmation.showModal();
}
document.getElementById("cancel").onclick = () => confirmation.close();

async function restart(action, settings) {
  if (stopped || transferring) {
    return;
  }
  connections.hidePopover();
  document.getElementById("connect").disabled = true;
  dialog.close();
  toolbar.hidden = true;
  canvas.hidden = true;
  statusPanel.hidden = false;
  document.l10n.setAttributes(
    statusPanel.querySelector("p"),
    "stealth-restarting"
  );
  stopSession();
  try {
    const { exitCode } = await child.wait();
    if (exitCode || leaving) {
      throw new Error("Shutdown failed");
    }
    await queue;
    notify();
    if (["snapshot", "restore", "reset", "discard"].includes(action)) {
      const job = await Subprocess.call({ command, arguments: [disk, action] });
      if ((await job.wait()).exitCode) {
        notify("profile-error");
      }
    }
    if (action == "tor") {
      cancelled = false;
      torStop.hidden = false;
      document.l10n.setAttributes(
        statusPanel.querySelector("p"),
        "stealth-tor-progress",
        { percent: 0 }
      );
      try {
        await startTor(settings);
      } catch {
        stopTor();
        if (!cancelled) {
          notify("tor-failed");
        }
      } finally {
        torStop.hidden = true;
      }
      document.l10n.setAttributes(
        statusPanel.querySelector("p"),
        tor ? "stealth-tor-starting" : "stealth-starting"
      );
    }
    if (!leaving) {
      lastTabs = null;
      const useProxy = action == "proxy";
      route = useProxy
        ? action
        : action == "connect"
          ? "mac"
          : tor
            ? "tor"
            : "offline";
      stopped = false;
      await start(useProxy ? settings : null);
    }
  } catch (error) {
    if (!leaving) {
      stopped = false;
      failed(error);
    }
  }
}
macSwitch.onclick = () => {
  connections.hidePopover();
  confirmAction(
    macSwitch.getAttribute("aria-checked") == "true" ? "disconnect" : "connect"
  );
};
for (const button of document.querySelectorAll("[data-action]")) {
  button.onclick = () => confirmAction(button.dataset.action);
}

const chunkSize = 48 * 1024;
const fileLimit = 32 * 1024 * 1024;
const upload = document.querySelector('input[type="file"]');
let entries = [];

async function listFiles() {
  entries = await rpc("files");
  files.replaceChildren(
    ...entries.map(
      ([name, size], i) => new Option(name + " (" + size + " B)", i)
    )
  );
  document.getElementById("delete").disabled = !entries.length;
  document.getElementById("save").disabled = !entries.length;
}

async function transfer(task) {
  if (transferring) {
    return;
  }
  transferring = true;
  updateLoaders();
  notify();
  try {
    if (await task()) {
      notify("success");
    }
  } catch {
    notify("file-error");
  } finally {
    transferring = false;
    updateLoaders();
  }
}

async function importFile(file) {
  if (!file || file.size > fileLimit) {
    throw new Error("Invalid file");
  }
  for (let offset = 0; offset < file.size || !offset; offset += chunkSize) {
    const bytes = new Uint8Array(
      await file.slice(offset, offset + chunkSize).arrayBuffer()
    );
    await rpc("put", {
      name: file.name,
      offset,
      data: btoa(String.fromCharCode(...bytes)),
      last: offset + bytes.length == file.size,
    });
  }
  await listFiles();
  return true;
}

async function saveFile() {
  const [name, size] = entries[files.selectedIndex];
  if (
    !Number.isSafeInteger(size) ||
    size < 0 ||
    size > fileLimit ||
    /[\\/\p{Cc}]/u.test(name)
  ) {
    throw new Error("Invalid file");
  }
  const picker = Cc["@mozilla.org/filepicker;1"].createInstance(
    Ci.nsIFilePicker
  );
  picker.init(
    window.browsingContext,
    await document.l10n.formatValue("stealth-save"),
    Ci.nsIFilePicker.modeSave
  );
  picker.defaultString = name;
  const choice = await new Promise(resolve => picker.open(resolve));
  if (
    ![Ci.nsIFilePicker.returnOK, Ci.nsIFilePicker.returnReplace].includes(
      choice
    )
  ) {
    return false;
  }
  const bytes = new Uint8Array(size);
  for (let offset = 0; offset < size; offset += chunkSize) {
    const block = atob(await rpc("get", { name, offset }));
    if (block.length != Math.min(size - offset, chunkSize)) {
      throw new Error("Download changed");
    }
    for (let i = 0; i < block.length; i++) {
      bytes[offset + i] = block.charCodeAt(i);
    }
  }
  await IOUtils.write(picker.file.path, bytes, {
    noOverwrite: choice != Ci.nsIFilePicker.returnReplace,
  });
  return true;
}

document.getElementById("tools").onclick = async () => {
  dialog.showModal();
  notify();
  const info = document.getElementById("snapshot-info");
  const buttons = dialog.querySelectorAll(
    '[data-action="restore"], [data-action="discard"]'
  );
  for (const button of buttons) {
    button.disabled = true;
  }
  try {
    const snapshot = await IOUtils.stat(PathUtils.join(dir, "snapshot.raw"));
    document.l10n.setAttributes(info, "stealth-snapshot-time", {
      date: snapshot.lastModified,
    });
    for (const button of buttons) {
      button.disabled = false;
    }
  } catch (error) {
    document.l10n.setAttributes(
      info,
      error.name == "NotFoundError"
        ? "stealth-no-snapshot"
        : "stealth-profile-error"
    );
  }
  transfer(listFiles);
};
document.getElementById("done").onclick = () => dialog.close();
dialog.onclose = () => {
  clipboard.value = "";
  (canvas.classList.contains("blank") ? address : canvas).focus();
};
document.getElementById("upload").onclick = () => upload.click();
upload.onchange = () => {
  const file = upload.files[0];
  upload.value = "";
  transfer(() => importFile(file));
};
document.getElementById("refresh").onclick = () => transfer(listFiles);
document.getElementById("delete").onclick = () => {
  const entry = entries[files.selectedIndex];
  if (entry) {
    confirmAction("delete", entry[0]);
  }
};
document.getElementById("save").onclick = () => transfer(saveFile);
for (const action of ["read", "copy", "send"]) {
  document.getElementById(action).onclick = async () => {
    try {
      if (action == "read") {
        clipboard.value = await rpc("clipboardOut");
      } else if (action == "send") {
        await rpc("clipboardIn", { text: clipboard.value });
      } else {
        Cc["@mozilla.org/widget/clipboardhelper;1"]
          .getService(Ci.nsIClipboardHelper)
          .copyString(clipboard.value);
      }
      notify("success");
    } catch {
      notify("error");
    }
  };
}

const requestPanel = document.getElementById("request-panel");
const requestToggle = document.getElementById("requests");
const requestRows = document.getElementById("request-rows");
const localEditor = document.getElementById("local-editor");
const localForm = document.getElementById("local-form");
const localMethod = document.getElementById("local-method");
const localPath = document.getElementById("local-path");
const localBody = document.getElementById("local-body");
const localReply = document.getElementById("local-reply");
const testPage = document.getElementById("test-page");
const testToggle = document.getElementById("open-test");
const testForm = document.getElementById("test-submit");
const testResult = document.getElementById("test-result");
const localSend = document.getElementById("local-send");
const localCancel = document.getElementById("local-cancel");
let held = false;
let sending = false;
let requests = [];
let methodFilter = "";
let requestVersion = 0;
let requestTab;

function setHeld(value) {
  held = value;
  localEditor.classList.toggle("paused", held);
  for (const control of testForm.elements) {
    control.disabled = held;
  }
  for (const button of requestRows.children) {
    button.disabled = held;
  }
  document.l10n.setAttributes(
    localEditor.querySelector("summary"),
    held ? "stealth-test-paused" : "stealth-request-edit"
  );
  document.l10n.setAttributes(
    localEditor.querySelector("p"),
    held ? "stealth-test-review" : "stealth-request-local"
  );
  document.l10n.setAttributes(
    localSend,
    held ? "stealth-test-send" : "stealth-request-send"
  );
  document.l10n.setAttributes(
    localCancel,
    held ? "stealth-test-drop" : "stealth-cancel"
  );
}

function showTestPage(show) {
  resetEditor();
  testPage.hidden = !show;
  document.querySelector(".workspace").classList.toggle("testing", show);
  testToggle.setAttribute("aria-expanded", String(show));
  testResult.removeAttribute("data-l10n-id");
  testResult.textContent = "";
  testForm.reset();
  if (show) {
    document.getElementById("test-value").focus();
  }
}

testToggle.onclick = () => showTestPage(testPage.hidden);
document.getElementById("leave-test").onclick = () => showTestPage(false);
testForm.onsubmit = event => {
  event.preventDefault();
  if (held || sending) {
    return;
  }
  const method = event.submitter?.value || "GET";
  const message = document.getElementById("test-value").value;
  editCopy({
    method,
    path:
      method == "GET"
        ? "/search?q=" + encodeURIComponent(message)
        : "/messages",
  });
  if (method == "POST") {
    localBody.value = message;
  }
  setHeld(true);
  document.l10n.setAttributes(testResult, "stealth-test-paused");
  localEditor.scrollIntoView({ block: "nearest" });
};

function resetEditor() {
  localForm.reset();
  localEditor.open = false;
}

function editCopy(row) {
  resetEditor();
  localMethod.value = row.method;
  localBody.hidden = row.method != "POST";
  localPath.value = row.path;
  localEditor.open = true;
  localPath.focus();
}

function drawRequests() {
  const visible = requests.filter(
    r => !methodFilter || r.method == methodFilter
  );
  document.getElementById("request-count").textContent = String(visible.length);
  document.getElementById("request-empty").hidden = visible.length > 0;
  const items = visible.map(row => {
    const button = document.createElement("button");
    button.disabled = held;
    button.dir = "ltr";
    const method = document.createElement("b");
    method.textContent = row.method;
    const path = document.createElement("span");
    path.textContent = row.path;
    const status = document.createElement("span");
    if (row.status) {
      status.textContent = String(row.status);
    } else {
      document.l10n.setAttributes(
        status,
        row.status === 0 ? "stealth-request-failed" : "stealth-request-pending"
      );
    }
    const host = document.createElement("small");
    host.textContent = row.host;
    const duration = document.createElement("time");
    duration.textContent = row.ms == null ? "" : row.ms + " ms";
    button.title = row.host + row.path;
    button.append(method, path, status, host, duration);
    button.onclick = () => editCopy(row);
    return button;
  });
  requestRows.replaceChildren(...items);
}

async function updateRequests(fields = {}) {
  const version = requestVersion;
  try {
    const rows = await rpc("requests", fields);
    if (version != requestVersion || requestPanel.hidden || stopped) {
      return;
    }
    if (JSON.stringify(requests) != JSON.stringify(rows)) {
      requests = rows;
      drawRequests();
    }
  } catch {
    if (!stopped && version == requestVersion) {
      notify("error");
    }
  }
}

function hideRequests() {
  requestVersion++;
  requestPanel.hidden = true;
  requestToggle.setAttribute("aria-expanded", "false");
  requests = [];
  drawRequests();
  showTestPage(false);
}

requestToggle.onclick = () => {
  if (requestPanel.hidden) {
    requestVersion++;
    requestPanel.hidden = false;
    requestToggle.setAttribute("aria-expanded", "true");
    drawRequests();
    updateRequests({ enabled: true });
  } else {
    hideRequests();
    updateRequests({ enabled: false });
    requestToggle.focus();
  }
};
document.getElementById("close-requests").onclick = () => requestToggle.click();
document.getElementById("clear-requests").onclick = () => {
  requestVersion++;
  resetEditor();
  updateRequests({ clear: true });
};
for (const filter of document.querySelectorAll("[data-filter]")) {
  filter.onclick = () => {
    methodFilter = filter.dataset.filter;
    for (const item of document.querySelectorAll("[data-filter]")) {
      item.setAttribute("aria-pressed", String(item == filter));
    }
    drawRequests();
  };
}

localMethod.onchange = () => {
  localBody.hidden = localMethod.value != "POST";
};
localForm.onreset = () => {
  if (held) {
    setHeld(false);
    document.l10n.setAttributes(testResult, "stealth-test-dropped");
    localEditor.open = false;
  }
  localBody.hidden = true;
  localReply.removeAttribute("data-l10n-id");
  localReply.textContent = "";
};
localForm.onsubmit = async event => {
  event.preventDefault();
  if (sending) {
    return;
  }
  sending = true;
  localSend.disabled = localCancel.disabled = true;
  const wasHeld = held;
  const version = requestVersion;
  const method = localMethod.value;
  localReply.removeAttribute("data-l10n-id");
  localReply.textContent = "";
  try {
    const result = await rpc("localRequest", {
      method,
      path: localPath.value,
      body: method == "POST" ? localBody.value : "",
    });
    if (version == requestVersion) {
      updateRequests();
      localReply.textContent =
        result.status + " · " + method + " " + result.path + "\n" + result.body;
      if (wasHeld && held) {
        setHeld(false);
        testResult.removeAttribute("data-l10n-id");
        testResult.textContent = localReply.textContent;
        localEditor.open = false;
      }
    }
  } catch {
    if (version == requestVersion) {
      document.l10n.setAttributes(localReply, "stealth-request-error");
    }
  } finally {
    sending = false;
    localSend.disabled = localCancel.disabled = false;
  }
};

start().catch(failed);
