"""Probe the real Stealth tab against a loopback-only fake HTTP and SOCKS proxy."""
from pathlib import Path
import os
import socketserver
import subprocess
import tempfile
import threading


class Proxy(socketserver.StreamRequestHandler):
    timeout = 15

    def handle(self):
        f = self.rfile
        first = f.read(1)
        if not first:
            return
        if first == b"C":
            line = first + f.readline()
            headers = []
            while True:
                field = f.readline()
                if not field or field == b"\r\n":
                    break
                headers.append(field)
            if (line != b"CONNECT http.test:80 HTTP/1.1\r\n"
                    or b"Proxy-Authorization: Basic dTpw\r\n" not in headers):
                return
            self.wfile.write(b"HTTP/1.1 200 OK\r\n\r\n")
            title = b"http"
        elif first == b"\x05":
            method = f.read(2)
            if method not in (b"\x01\x02", b"\x01\x00"):
                return
            self.wfile.write(b"\x05" + method[1:])
            if method[1]:
                if f.read(5) != b"\x01\x01u\x01p":
                    self.wfile.write(b"\x01\x01")
                    return
                self.wfile.write(b"\x01\x00")
                title = b"socks5"
            else:
                title = b"local"
            if f.read(4) != b"\x05\x01\x00\x03":
                return
            name = f.read(f.read(1)[0])
            if name != title + b".test" or f.read(2) != b"\x00P":
                return
            self.wfile.write(b"\x05\x00\x00\x01" + bytes(6))
        else:
            return
        if f.readline().startswith(b"GET / "):
            while f.readline() not in (b"", b"\r\n"):
                pass
            self.wfile.write(b"HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nConnection: close\r\n\r\n"
                             b"<title>via " + title + b"</title>")


here = Path(__file__).resolve().parent
firefox = here.parent / "firefox"
with socketserver.ThreadingTCPServer(("127.0.0.1", int(os.getenv("TEST_PROXY_PORT", "0"))), Proxy) as server, tempfile.TemporaryDirectory() as tmp:
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    script = Path(tmp) / "probe.js"
    script.write_text((here / "test-proxy.js").read_text().replace("TEST_PORT", str(server.server_address[1])))
    runner = [os.environ["PROBE_PYTHON"]] if "PROBE_PYTHON" in os.environ else ["./mach", "python", "--virtualenv", "desktop-theme"]
    subprocess.run([*runner,
                    ".agents/skills/desktop-probing/scripts/firefox-probe.py",
                    "--binary", str(next(firefox.glob("obj-*/dist/Material.app/Contents/MacOS/firefox"))),
                    "--realm", "chrome", "--async", "--script-file", str(script),
                    "--timeout-ms", "120000"], cwd=firefox, check=True)
