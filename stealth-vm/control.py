"""Private Chromium pipe and bounded commands from the host."""
import base64
from collections import deque
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler
import json
import os
from pathlib import Path
import select
import socket
import stat
import struct
import subprocess
import tempfile
import time
from urllib.parse import quote, urlsplit

HOME = "file:///run/blank.html"
DOWNLOADS = Path.home() / "Downloads"
SESSION = Path.home() / ".stealth-session.json"
CHUNK = 48 * 1024
LIMIT = 32 * 1024 * 1024


def web_url(url):
    if not isinstance(url, str) or len(url) > 4096 or "\x00" in url:
        return False
    try:
        parts = urlsplit(url)
        return (parts.scheme in ("http", "https") and bool(parts.hostname)
                and parts.username is None and "\\" not in parts.netloc)
    except ValueError:
        return False


def read_session():
    try:
        with SESSION.open("rb") as f:
            data = json.loads(f.read(1048576))
        urls, active = data["urls"], data["active"]
        if (isinstance(urls, list) and len(urls) <= 32
                and type(active) is int and 0 <= active < len(urls)
                and all(web_url(url) for url in urls)):
            return data
    except (OSError, ValueError, KeyError, TypeError, RecursionError):
        pass
    return None


class LocalEcho(BaseHTTPRequestHandler):
    def do_GET(self):
        size = int(self.headers.get("Content-Length", 0))
        data = self.rfile.read(size)
        self.send_response_only(200)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    do_POST = do_GET


def local_request(method, path, body):
    if (method not in ("GET", "POST") or not isinstance(path, str)
            or not path.startswith("/") or path.startswith("//") or len(path) > 1024
            or not isinstance(body, str) or len(body) > 4096 or (method == "GET" and body)):
        raise ValueError("invalid test request")
    target = quote(path, safe="/?=&%+.-_")
    # Both ends stay in this process. No DNS, TCP listener or external destination.
    client, server = socket.socketpair()
    with client, server:
        client.settimeout(2)
        server.settimeout(2)
        connection = HTTPConnection("local.test")
        connection.sock = client
        connection.request(method, target, body.encode())
        LocalEcho(server, ("local.test", 0), None)
        with connection.getresponse() as response:
            return dict(status=response.status, path=target, body=response.read().decode())


class Control:
    def __init__(self, command, online):
        self.online = online
        self.loading = False
        self.downloads = set()
        self.recording = False
        self.requests = deque(maxlen=100)
        self.order = {}
        self.restoring = {}
        self.saved = read_session()
        self.pending_restore = bool(self.saved)
        self.save_failed = False
        incoming, self.writer = os.pipe()
        self.reader, outgoing = os.pipe()

        def remap():
            os.dup2(incoming, 3)
            os.dup2(outgoing, 4)

        self.browser = subprocess.Popen(
            command + ["--remote-debugging-pipe", "--user-data-dir=" + str(Path.home() / ".config/chromium")],
            pass_fds=(3, 4, incoming, outgoing), preexec_fn=remap)
        os.close(incoming)
        os.close(outgoing)
        self.pending = bytearray()
        self.seq = 0
        self.active = None
        self.session = None
        self.cpu = (0, 0)
        self.upload = None
        DOWNLOADS.mkdir(exist_ok=True)
        self.dirfd = os.open(DOWNLOADS, os.O_DIRECTORY | os.O_NOFOLLOW)
        self.call("Browser.setDownloadBehavior", behavior="allow", downloadPath=str(DOWNLOADS),
                  eventsEnabled=True)

    def call(self, method, session=None, wait=True, **params):
        self.seq += 1
        req = dict(id=self.seq, method=method, params=params)
        if session:
            req["sessionId"] = session
        data = json.dumps(req).encode() + b"\0"
        while data:
            data = data[os.write(self.writer, data):]
        if not wait:
            return
        deadline = time.monotonic() + 8
        while True:
            if 0 not in self.pending:
                if not select.select([self.reader], [], [], max(0, deadline - time.monotonic()))[0]:
                    raise TimeoutError(method)
                self.read_events()
            while 0 in self.pending:
                msg = self.next_message()
                if msg.get("id") == self.seq:
                    if "error" in msg:
                        raise ValueError(msg["error"])
                    return msg["result"]

    def read_events(self):
        block = os.read(self.reader, 65536)
        if not block:
            raise EOFError("Chromium pipe")
        self.pending.extend(block)
        if len(self.pending) > 4194304:
            raise ValueError("large event")

    def next_message(self):
        end = self.pending.index(0)
        data = self.pending[:end]
        del self.pending[:end + 1]
        msg = json.loads(data)
        event = msg.get("method")
        params = msg.get("params", {})
        if event == "Browser.downloadWillBegin":
            self.downloads.add(params["guid"])
        elif event == "Browser.downloadProgress" and params["state"] != "inProgress":
            self.downloads.discard(params["guid"])
        elif event and self.session and msg.get("sessionId") == self.session:
            if event in ("Page.frameStartedLoading", "Page.frameStoppedLoading") and params["frameId"] == self.active:
                self.loading = event == "Page.frameStartedLoading"
            if self.recording:
                self.record_event(event, params)
        return msg

    def record_event(self, event, params):
        if event not in ("Network.requestWillBeSent", "Network.responseReceived", "Network.loadingFailed"):
            return
        key = params.get("requestId")
        previous = next((r for r in reversed(self.requests) if r["key"] == key), None)
        stamp = params.get("timestamp", 0)
        if previous and previous["status"] is None:
            response = params.get("response") or params.get("redirectResponse")
            if response or event == "Network.loadingFailed":
                previous["status"] = response["status"] if response else 0
                previous["ms"] = max(0, round((stamp - previous["start"]) * 1000))
        if event != "Network.requestWillBeSent":
            return
        req = params["request"]
        if req["method"] not in ("GET", "POST") or not web_url(req["url"]):
            return
        url = urlsplit(req["url"])
        self.requests.append(dict(key=key, start=stamp, method=req["method"],
                                  host=url.hostname[:253], path=(url.path or "/")[:256],
                                  status=None, ms=None))

    def observe(self):
        self.requests.clear()
        if self.recording:
            self.call("Network.enable", self.session, maxPostDataSize=0,
                      maxTotalBufferSize=0, maxResourceBufferSize=0)

    def pages(self):
        targets = {t["targetId"]: t for t in self.call("Target.getTargets")["targetInfos"]
                   if t["type"] == "page" and not t.get("subtype")}
        self.order = {key: targets[key] for key in self.order if key in targets}
        self.order.update(targets)
        return self.order

    def remember(self, pages):
        if not self.online:
            return
        # CDP can report the start page or about:blank before a load commits.
        urls = {}
        for key, page in pages.items():
            url = page["url"]
            if web_url(url):
                urls[key] = url
                self.restoring.pop(key, None)
            elif key in self.restoring:
                urls[key] = self.restoring[key]
        keys = list(urls)[:32]
        # An untouched start page must not replace the previous session.
        if not keys and self.pending_restore:
            return
        self.pending_restore = False
        data = dict(urls=[urls[k] for k in keys],
                    active=keys.index(self.active) if self.active in keys else 0)
        if data == self.saved:
            self.save_failed = False
            return
        try:
            if keys:
                with tempfile.NamedTemporaryFile(dir=SESSION.parent, delete=False) as f:
                    try:
                        f.write(json.dumps(data, ensure_ascii=False).encode())
                        f.flush()
                        os.fsync(f.fileno())
                        os.replace(f.name, SESSION)
                    except OSError:
                        os.unlink(f.name)
                        raise
            else:
                SESSION.unlink(missing_ok=True)
            self.saved = data
            self.save_failed = False
        except OSError:
            self.save_failed = True

    def resume(self, pages):
        if (not self.online or not self.pending_restore or len(pages) != 1
                or pages[self.active]["url"] != HOME):
            raise ValueError("session")
        urls = self.saved["urls"]
        keys = [self.active]
        self.call("Page.navigate", self.session, wait=False, url=urls[0])
        for url in urls[1:]:
            key = self.call("Target.createTarget", url=url)["targetId"]
            keys.append(key)
            self.order[key] = None
        self.restoring = dict(zip(keys, urls))
        self.activate(keys[self.saved["active"]])
        self.pending_restore = False

    def activate(self, key):
        if self.session:
            try:
                self.call("Target.detachFromTarget", sessionId=self.session)
            except ValueError:
                pass
        self.call("Target.activateTarget", targetId=key)
        self.session = self.call("Target.attachToTarget", targetId=key, flatten=True)["sessionId"]
        self.active = key
        self.loading = False
        self.call("Page.enable", self.session)
        self.observe()

    def metrics(self):
        mem = {line.split(":")[0]: int(line.split()[1]) for line in
               Path("/proc/meminfo").read_text().splitlines()}
        ticks = list(map(int, Path("/proc/stat").read_text().splitlines()[0].split()[1:9]))
        total, idle = sum(ticks), sum(ticks[3:5])
        elapsed = max(total - self.cpu[0], 1)
        usage = 100 - round(100 * (idle - self.cpu[1]) / elapsed)
        self.cpu = total, idle
        disk = os.fstatvfs(self.dirfd)
        return dict(cpu=usage, memory=(mem["MemTotal"]-mem["MemAvailable"])//1024,
                    capacity=disk.f_blocks * disk.f_frsize // 1048576,
                    free=disk.f_bavail * disk.f_frsize // 1048576,
                    online=self.online)

    def command(self, req):
        op = req["op"]
        if op == "files":
            result = []
            for name in sorted(os.listdir(self.dirfd)):
                if name.startswith(".") or name.endswith(".crdownload"):
                    continue
                info = os.stat(name, dir_fd=self.dirfd, follow_symlinks=False)
                if stat.S_ISREG(info.st_mode):
                    result.append([name, info.st_size])
                if len(result) == 100:
                    break
            return result
        if op in ("put", "get", "delete"):
            return self.transfer(req)
        if op == "clipboardIn":
            text = req["text"].encode()
            if len(text) > 32768:
                raise ValueError("clipboard")
            subprocess.run(["xclip", "-selection", "clipboard", "-in"], input=text,
                           timeout=3, check=True)
            return True
        if op == "clipboardOut":
            with subprocess.Popen(["xclip", "-selection", "clipboard", "-out"],
                                  stdout=subprocess.PIPE) as clip:
                try:
                    if not select.select([clip.stdout], [], [], 3)[0]:
                        raise TimeoutError()
                    text = clip.stdout.read(32769)
                finally:
                    clip.kill()
            if len(text) > 32768:
                raise ValueError("clipboard")
            return text.decode()
        pages = self.pages()
        if self.active not in pages:
            self.activate(next(iter(pages)))
        if op == "requests":
            if req.get("clear"):
                self.requests.clear()
            if "enabled" in req and self.recording != req["enabled"]:
                self.recording = bool(req["enabled"])
                self.observe()
                if not self.recording:
                    self.call("Network.disable", self.session)
            return [dict(method=r["method"], host=r["host"], path=r["path"],
                         status=r["status"], ms=r["ms"]) for r in reversed(self.requests)]
        if op == "localRequest":
            start = time.monotonic()
            result = local_request(req["method"], req["path"], req["body"])
            if self.recording:
                self.requests.append(dict(key=None, start=start, method=req["method"], host="local.test",
                                          path=result["path"].split("?")[0][:256], status=result["status"],
                                          ms=round((time.monotonic() - start) * 1000)))
            return result
        if op == "state":
            self.remember(pages)
            count = (len(self.saved["urls"]) if self.pending_restore and len(pages) == 1
                     and pages[self.active]["url"] == HOME else 0)
            return dict(activityFrames=True, saved=count, saveFailed=self.save_failed, active=self.active, tabs=[
                dict(id=k, title=t["title"][:100], url=t["url"][:4096])
                for k, t in list(pages.items())[:32]], **self.metrics())
        if op == "resume":
            self.resume(pages)
        elif op == "new":
            if len(pages) >= 32:
                raise ValueError("tabs")
            self.activate(self.call("Target.createTarget", url=HOME)["targetId"])
        elif op == "activate" and req["id"] in pages:
            self.activate(req["id"])
        elif op == "close" and len(pages) > 1:
            old = self.active
            self.activate(next(k for k in pages if k != old))
            self.call("Target.closeTarget", targetId=old)
        elif op in ("home", "navigate"):
            url = HOME
            if op == "navigate":
                url = req["url"]
                if not self.online or not web_url(url):
                    raise ValueError("url")
            self.restoring.pop(self.active, None)
            self.call("Page.navigate", self.session, wait=False, url=url)
        elif op == "reload":
            self.call("Page.reload", self.session)
        elif op in ("back", "forward"):
            history = self.call("Page.getNavigationHistory", self.session)
            index = history["currentIndex"] + (1 if op == "forward" else -1)
            if 0 <= index < len(history["entries"]):
                self.call("Page.navigateToHistoryEntry", self.session,
                          entryId=history["entries"][index]["id"])
        else:
            raise ValueError("command")
        return True

    def transfer(self, req):
        name, offset = req["name"], req.get("offset", 0)
        if (not name or name.startswith(".") or "/" in name or "\\" in name
                or name.endswith(".crdownload") or not 0 <= offset <= LIMIT):
            raise ValueError("file")
        if req["op"] == "delete":
            info = os.stat(name, dir_fd=self.dirfd, follow_symlinks=False)
            if not stat.S_ISREG(info.st_mode):
                raise ValueError("file")
            os.unlink(name, dir_fd=self.dirfd)
            return True
        if req["op"] == "get":
            fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=self.dirfd)
            with os.fdopen(fd, "rb") as f:
                info = os.fstat(fd)
                if not stat.S_ISREG(info.st_mode) or info.st_size > LIMIT:
                    raise ValueError("file")
                f.seek(offset)
                return base64.b64encode(f.read(CHUNK)).decode()
        data = base64.b64decode(req["data"], validate=True)
        if len(data) > CHUNK or offset + len(data) > LIMIT:
            raise ValueError("file")
        if not offset:
            if self.upload:
                self.upload.close()
            fd = os.open(".incoming", os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW,
                         0o600, dir_fd=self.dirfd)
            self.upload = os.fdopen(fd, "wb")
            self.name = name
        if self.name != name or self.upload.tell() != offset:
            raise ValueError("offset")
        self.upload.write(data)
        if req["last"]:
            self.upload.close()
            self.upload = None
            os.link(".incoming", name, src_dir_fd=self.dirfd, dst_dir_fd=self.dirfd)
            os.unlink(".incoming", dir_fd=self.dirfd)
        return True

    def reply(self, conn, stream, length):
        if not 0 < length <= 262144:
            raise ValueError("request length")
        payload = bytearray()
        while len(payload) < length:
            block = stream.read(length - len(payload))
            if not block:
                raise EOFError()
            payload.extend(block)
        try:
            result = dict(value=self.command(json.loads(payload)))
        except Exception as error:
            print("Control error:", type(error).__name__, flush=True)
            result = dict(error=True)
        data = json.dumps(result, ensure_ascii=False).encode()
        if len(data) > 262144:
            data = b'{"error":true}'
        conn.sendall(struct.pack("<I", len(data)) + data)
