"""Build the arm64 Image and a small Linux newc initramfs, without root."""
import gzip
import wave
import hashlib
import io
from pathlib import Path
import stat
import struct
import subprocess
import tarfile
import sys

builder = "--builder" in sys.argv

build = Path(".build")
build.mkdir(exist_ok=True)


def fetch(path, digest):
    target = build / Path(path).name
    if not target.exists():
        url = "https://dl-cdn.alpinelinux.org/alpine/v3.23/" + path
        subprocess.run(["curl", "-fsSL", "--retry", "2", url, "-o", str(target)+".part"], check=True)
        Path(str(target)+".part").replace(target)
    if hashlib.sha256(target.read_bytes()).hexdigest() != digest:
        raise ValueError(f"Bad checksum for {target}, remove it and retry")
    return target


root = fetch("releases/aarch64/alpine-minirootfs-3.23.8-aarch64.tar.gz",
             "3f1bd6811370264cc363bb991ff15ac67621b239ea6e25ff2eb22af3d0641473")
package = fetch("main/aarch64/linux-virt-6.18.68-r0.apk",
                "59b1fee473bdfb3809b408800925334a74231e984d31859f45a3d5436764b2e8")
archive = io.BytesIO()


def add(name, mode, data=b""):
    path = name.encode() + b"\0"
    fields = [archive.tell()+1, mode, 0, 0, 1, 0, len(data), 0, 0, 0, 0, len(path), 0]
    archive.write(b"070701" + b"".join(b"%08x" % v for v in fields) + path)
    archive.write(bytes(-archive.tell() % 4))
    archive.write(data)
    archive.write(bytes(-archive.tell() % 4))


with tarfile.open(root) as fs:
    for m in fs:
        name = m.name.removeprefix("./")
        if not builder and (name == "sbin/apk" or name.startswith(
                ("usr/share/apk", "etc/apk", "lib/apk", "usr/lib/libapk", "var/cache/apk"))):
            continue
        if m.isdir():
            add(name, stat.S_IFDIR | m.mode)
        elif m.issym():
            add(name, stat.S_IFLNK | 0o777, m.linkname.encode())
        elif m.isfile() or m.islnk():
            add(name, stat.S_IFREG | m.mode, fs.extractfile(m).read())

# An APK contains concatenated tar streams. Unwrap Alpine's EFI zboot header.
with tarfile.open(fileobj=io.BytesIO(gzip.decompress(package.read_bytes())), ignore_zeros=True) as apk:
    read = lambda path: apk.extractfile(path).read()
    boot = read("boot/vmlinuz-virt")
    offset, size = struct.unpack_from("<II", boot, 8)
    image = gzip.decompress(boot[offset:offset+size])
    if boot[4:8] != b"zimg" or image[56:60] != b"ARMd":
        raise ValueError("Unexpected arm64 kernel format")
    (build / "Image").write_bytes(image)

    base = "lib/modules/6.18.68-0-virt/"
    deps = dict(line.split(":", 1) for line in read(base+"modules.dep").decode().splitlines())
    paths = {Path(p).name.split(".")[0]: p for p in deps}
    loaded = set()
    add("drivers", stat.S_IFDIR | 0o755)

    def include(path):
        if path in loaded:
            return
        for dep in deps[path].split():
            include(dep)
        name = f"drivers/{len(loaded):03}-{Path(path).stem}"
        add(name, stat.S_IFREG | 0o644, gzip.decompress(read(base+path)))
        loaded.add(path)

    for driver in ("virtio_blk virtio-gpu virtio_input virtio-rng vmw_vsock_virtio_transport "
                   "evdev xhci-pci hid-generic usbhid ext4").split():
        include(paths[driver])
    if builder:
        include(paths["virtiofs"])

add("init", stat.S_IFREG | 0o755, Path("init").read_bytes())
for script in ("session", "bridge.py", "display.py", "control.py", "web.py", "xorg.conf", "start.html"):
    add(script, stat.S_IFREG | 0o644, Path(script).read_bytes())
silence = io.BytesIO()
with wave.open(silence, "wb") as wav:
    wav.setparams((1, 2, 48000, 0, "NONE", "NONE"))
    wav.writeframes(bytes(96000))
add("silence.wav", stat.S_IFREG | 0o444, silence.getvalue())
# Eight YUV420 color bars. Chromium loops the synthetic source.
pattern = b"YUV4MPEG2 W640 H480 F15:1 Ip A1:1 C420jpeg\nFRAME\n"
for samples, width, height in [
    ([235, 210, 170, 145, 106, 81, 41, 16], 640, 480),
    ([128, 16, 166, 54, 202, 90, 240, 128], 320, 240),
    ([128, 146, 16, 34, 222, 240, 110, 128], 320, 240),
]:
    pattern += b"".join(bytes([sample]) * (width // 8) for sample in samples) * height
pattern += b"FRAME\n" + pattern.split(b"FRAME\n", 1)[1]
add("pattern.y4m", stat.S_IFREG | 0o444, pattern)
add("TRAILER!!!", 0)
(build / "initrd.gz").write_bytes(gzip.compress(archive.getvalue(), compresslevel=2, mtime=0))
