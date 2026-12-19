"""Exercise the same binary pipe as the Firefox canvas, with an isolated disk."""
from pathlib import Path
import struct
import subprocess
import tempfile
import time

host = Path("Material Stealth.app/Contents/MacOS/Stealth").resolve()
with tempfile.TemporaryDirectory(dir=".build") as tmp:
    disk = Path(tmp).resolve() / "profile.raw"
    with subprocess.Popen([host, disk, "--tab"], stdin=subprocess.PIPE, stdout=subprocess.PIPE) as vm:
        def request(commands=b""):
            vm.stdin.write(commands + b"frame\n")
            vm.stdin.flush()
            size, = struct.unpack("<I", vm.stdout.read(4))
            assert size <= 40 * 65537 and not size % 65537
            data = vm.stdout.read(size)
            assert len(data) == size
            for i in range(0, size, 65537):
                n = data[i]
                assert n < 40
                screen[n*65536:(n+1)*65536] = data[i+1:i+65537]

        screen = bytearray(1024 * 640 * 4)
        request()
        time.sleep(.5)
        request()
        # X11 can leave a one-pixel border around the kiosk.
        for y in range(1, 639):
            start = (y * 1024 + 1) * 4
            assert screen[start:start + 1022 * 4] == b"\xff" * (1022 * 4)
        print("Blank guest tab verified")
        vm.stdin.close()
        assert vm.wait(timeout=15) == 0
