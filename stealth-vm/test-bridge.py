"""Integration test. Only this disposable guest serves a local HTTP fixture."""
import base64
from contextlib import contextmanager
import json
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import tempfile
import time


def fixture(work):
    app = work / "Test.app"
    subprocess.run(["cp", "-cR", "Material Stealth.app", app], check=True)
    (work / ".build").mkdir()
    for pattern in ["alpine-minirootfs*.tar.gz", "linux-virt-*.apk"]:
        for item in Path(".build").glob(pattern):
            (work / item).symlink_to(item.resolve())
    for name in ["init", "display.py", "control.py", "web.py", "xorg.conf", "start.html"]:
        (work / name).symlink_to(Path(name).resolve())
    # Grant capture only inside the disposable fixture, never in the shipped VM.
    guest = Path("bridge.py").read_text().replace('command = ["chromium",',
        'command = ["chromium", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required",')
    (work / "bridge.py").write_text(guest)
    server = """mkdir /tmp/site
cat >/tmp/site/media.html <<'HTML'
<title>Loading</title>
<script>
(async () => {
  const stream = await navigator.mediaDevices.getUserMedia({video:true, audio:true});
  document.title="Stream open";
  const reader = new MediaStreamTrackProcessor({track:stream.getVideoTracks()[0]}).readable.getReader();
  const audio = new AudioContext();
  const analyser = audio.createAnalyser();
  audio.createMediaStreamSource(stream).connect(analyser);
  await audio.resume();
  document.title="Audio ready";
  const canvas = document.createElement('canvas');
  canvas.width=640;
  canvas.height=480;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  let peak = 0;
  let frames = 0;
  for (let i=0;i<3;i++) {
    await new Promise(resolve=>setTimeout(resolve,450));
    const {value:frame} = await reader.read();
    const pixels = new Uint8Array(frame.allocationSize());
    const [y] = await frame.copyTo(pixels);
    const start = y.offset+240*y.stride;
    const values = [40,360,600].map(x=>pixels[start+x]);
    ctx.drawImage(frame,0,0);
    const white = ctx.getImageData(40,240,1,1).data[0];
    const black = ctx.getImageData(600,240,1,1).data[0];
    if (values[0]===235 && values[1]===106 && values[2]===16 && white>220 && black<25) frames++;
    document.title = frame.format + " " + values.join(",");
    frame.close();
    const samples = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(samples);
    peak = Math.max(peak,...samples.map(Math.abs));
  }
  const motion = await new Promise(resolve=>{
    if (!window.Accelerometer) return resolve(false);
    const sensor = new Accelerometer();
    sensor.onreading=()=>resolve(true);
    sensor.onerror=()=>resolve(false);
    sensor.start();
    setTimeout(()=>resolve(false),500);
  });
  document.title = [frames,peak,motion,stream.getTracks().filter(t=>t.readyState==="live").length].join("/");
  stream.getTracks().forEach(t=>t.stop());
})().catch(error=>document.title=String(error));
</script>
HTML
test "$(grep -c ^processor /proc/cpuinfo)" = 2 || exit 1
test "$(awk '/MemTotal/ {print $2}' /proc/meminfo)" -le 2097152 || exit 1
test ! -e /dev/snd && test ! -e /dev/video0 && test ! -e /sys/class/net/eth0 || exit 1
echo '<title>First</title><script>fetch("/submit?hidden=value",{method:"POST",body:"private-body"})</script>' >/tmp/site/first.html
echo '<title>Second</title>' >/tmp/site/second.html
dd if=/dev/zero of=/tmp/site/download.bin bs=1024 count=32 2>/dev/null
printf sample >>/tmp/site/download.bin
cat >/tmp/serve.py <<'PYTHON'
import os, time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/slow":
            time.sleep(1)
            self.path = "/second.html"
        super().do_GET()
    def copyfile(self, source, output):
        if self.path == "/download.bin":
            output.write(source.read(32768))
            time.sleep(1)
        super().copyfile(source, output)
os.chdir("/tmp/site")
ThreadingHTTPServer(("127.0.0.1", 8765), Handler).serve_forever()
PYTHON
su browser -s /bin/sh -c 'exec python3 /tmp/serve.py' &
"""
    (work / "session").write_text(Path("session").read_text().replace(
        "export DISPLAY", server + "export DISPLAY"))
    subprocess.run([sys.executable, Path("guest.py").resolve()], cwd=work, check=True)
    shutil.copyfile(work / ".build/initrd.gz", app / "Contents/Resources/initrd.gz")
    subprocess.run(["codesign", "--force", "--sign", "-", "--entitlements", "vm.plist", app],
                   check=True)
    return app / "Contents/MacOS/Stealth"


@contextmanager
def boot(host, disk, online=False):
    with subprocess.Popen([host, disk, "--tab-online" if online else "--tab"],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE) as vm:
        def rpc(op, **fields):
            data = json.dumps(dict(op=op, **fields)).encode()
            vm.stdin.write(b"rpc %d\n" % len(data) + data)
            vm.stdin.flush()
            size, = struct.unpack("<I", vm.stdout.read(4))
            assert size <= 262144
            return json.loads(vm.stdout.read(size)).get("value")
        def activity():
            vm.stdin.write(b"frame status\n")
            vm.stdin.flush()
            size, = struct.unpack("<I", vm.stdout.read(4))
            assert 0 < size <= 40 * 65537 + 1 and (size - 1) % 65537 == 0
            return vm.stdout.read(size)[-1]
        rpc.activity = activity
        try:
            yield rpc
        finally:
            vm.stdin.close()
            assert vm.wait(timeout=15) == 0


def wait_for(check):
    for _ in range(50):
        if check():
            return
        time.sleep(.15)
    raise AssertionError("Guest did not reach expected state")


with tempfile.TemporaryDirectory(dir=".build") as tmp:
    work = Path(tmp).resolve()
    host = fixture(work)
    disk = work / "profile.raw"
    url = "http://127.0.0.1:8765/"
    with boot(host, disk, True) as rpc:
        state = rpc("state")
        assert state["online"] and 0 < state["free"] <= state["capacity"] <= 1024
        assert state["memory"] <= 2048
        assert rpc("navigate", url="file:///etc/passwd") is None
        assert rpc("new")
        wait_for(lambda: len(rpc("state")["tabs"]) == 2)
        assert rpc("close")
        wait_for(lambda: len(rpc("state")["tabs"]) == 1)
        assert rpc("requests", enabled=True) == []
        assert rpc("navigate", url=url+"first.html?hidden=test")
        def recorded():
            rows = rpc("requests")
            return (any(r["method"] == "GET" and r["path"] == "/first.html" and r["status"] == 200 for r in rows)
                    and any(r["method"] == "POST" and r["path"] == "/submit" and r["status"] == 501 for r in rows))
        wait_for(recorded)
        rows = rpc("requests")
        assert "hidden" not in repr(rows) and "private-body" not in repr(rows)
        assert rpc("requests", clear=True) == []
        assert rpc("requests", enabled=False) == []
        assert rpc("localRequest", method="GET", path="/sample?a=1", body="")["status"] == 200
        assert rpc("localRequest", method="POST", path="/sample", body="Привет")["body"] == "Привет"
        assert rpc("localRequest", method="POST", path="https://example.com", body="") is None
        print("GET/POST logging and local editor passed", flush=True)
        for action, page in [("navigate", "First"), ("navigate", "Second"),
                             ("back", "First"), ("forward", "Second")]:
            assert rpc(action, url=url+page.lower()+".html")
            wait_for(lambda: rpc("state")["tabs"][0]["title"] == page)
        assert rpc("navigate", url=url+"media.html")
        for _ in range(16):
            time.sleep(.5)
            progress = rpc("state")["tabs"][0]["title"]
            if "/" in progress:
                break
        media = rpc("state")["tabs"][0]["title"]
        print("Camera frames / audio peak / motion / live tracks:", media, flush=True)
        assert media == "3/0/false/2"
        assert rpc("navigate", url=url+"second.html")
        wait_for(lambda: rpc("state")["tabs"][0]["title"] == "Second")
        assert rpc("reload")
        time.sleep(.4)
        assert rpc("navigate", url=url+"slow")
        wait_for(lambda: rpc.activity() & 1)
        wait_for(lambda: rpc.activity() == 0)
        assert rpc("navigate", url=url+"download.bin")
        wait_for(lambda: rpc.activity() & 2)
        wait_for(lambda: rpc.activity() == 0)
        print("Page and download activity passed", flush=True)
        wait_for(lambda: ["download.bin", 32774] in rpc("files"))
        assert base64.b64decode(rpc("get", name="download.bin", offset=0)) == bytes(32768) + b"sample"
        assert rpc("home")
        assert rpc("clipboardIn", text="Привет")
        assert rpc("clipboardOut") == "Привет"
        assert rpc("get", name="../.profile", offset=0) is None
        data = bytes(range(256)) * 300
        for offset in (0, 49152):
            assert rpc("put", name="upload.bin", offset=offset, last=bool(offset),
                       data=base64.b64encode(data[offset:offset+49152]).decode())
        assert rpc("put", name="upload.bin", offset=0, last=True, data="") is None
        assert rpc("delete", name="../.stealth-session.json") is None
        assert rpc("delete", name="download.bin")
        assert rpc("files") == [["upload.bin", len(data)]]
        assert rpc("navigate", url=url+"first.html")
        wait_for(lambda: rpc("state")["tabs"][0]["title"] == "First")
        first = rpc("state")["active"]
        assert rpc("new")
        assert rpc("navigate", url=url+"second.html")
        wait_for(lambda: rpc("state")["tabs"][1]["title"] == "Second")
        assert rpc("activate", id=first)
        print("Navigation, tabs, clipboard and files passed", flush=True)
    for action in ["snapshot", "reset", "restore"]:
        subprocess.run([host, disk, action], check=True)
        if action != "snapshot":
            with boot(host, disk) as rpc:
                assert not rpc("state")["online"]
                assert rpc("navigate", url=url) is None
                if action == "reset":
                    assert rpc("files") == [] and rpc("state")["saved"] == 0
                else:
                    assert rpc("state")["saved"] == 2 and rpc("resume") is None
                    assert b"".join(base64.b64decode(rpc("get", name="upload.bin", offset=i))
                                    for i in [0,49152]) == data
    with boot(host, disk, True) as rpc:
        assert rpc("state")["saved"] == 2
        assert rpc("resume")
        wait_for(lambda: [t["title"] for t in rpc("state")["tabs"]] == ["First", "Second"])
        state = rpc("state")
        assert state["active"] == state["tabs"][0]["id"]
        assert not state["saveFailed"] and rpc("resume") is None
    subprocess.run([host, disk, "discard"], check=True)
    snapshot = work / "snapshot.raw"
    assert not snapshot.exists()
    snapshot.write_bytes(b"truncated")
    original = disk.stat().st_ino
    assert subprocess.run([host, disk, "restore"]).returncode != 0
    assert disk.stat().st_ino == original
    print("Snapshot, reset, restore, tab order, deletion and invalid image checks passed")
