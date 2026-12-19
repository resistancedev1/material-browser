"""One host connection per boot. Browser control stays inside the guest."""
import ctypes as c
import os
import re
import select
import socket
import subprocess
import time


def titles():
    x = c.CDLL("libX11.so.6")
    x.XOpenDisplay.restype = c.c_void_p
    x.XDefaultRootWindow.restype = c.c_ulong
    display = c.c_void_p(x.XOpenDisplay(None))
    if not display:
        raise RuntimeError("no X display")
    root = c.c_ulong(x.XDefaultRootWindow(display))
    try:
        while True:
            children = c.POINTER(c.c_ulong)()
            count = c.c_uint()
            parent, base = c.c_ulong(), c.c_ulong()
            x.XQueryTree(display, root, c.byref(base), c.byref(parent),
                         c.byref(children), c.byref(count))
            names = []
            for i in range(count.value):
                prop = subprocess.run(["xprop", "-id", hex(children[i]), "_NET_WM_NAME"],
                                      stdout=subprocess.PIPE).stdout
                if b'"' in prop:
                    names.append(prop.split(b'"')[1])
            x.XFree(children)
            yield names
    finally:
        x.XCloseDisplay(display)


def serve(conn):
    conn.settimeout(20)
    stream = conn.makefile("rb", buffering=0)
    line = stream.readline(64)
    if line in (b"start\n", b"tab\n", b"web\n"):
        fragment = ""
        expected = b"Material Stealth"
    elif re.fullmatch(rb"(write|read) [A-F0-9-]{36}\n", line):
        mode, token = line.decode().split()
        fragment = "#" + mode + "-" + token
        expected = b"Verified " + token.encode()
    else:
        raise ValueError("Invalid greeting")

    command = ["chromium", "--use-fake-device-for-media-stream",
               "--use-file-for-fake-audio-capture=/run/silence.wav",
               "--use-file-for-fake-video-capture=/run/pattern.y4m",
               "--kiosk", "--no-first-run", "--disable-gpu",
               "--no-default-browser-check", "--disable-background-networking",
               "--window-size=1024,640", "--window-position=0,0",
               "file:///run/start.html" + fragment]
    if line in (b"tab\n", b"web\n"):
        from control import Control, HOME
        command[-1] = HOME
        expected = b"New Tab"
        online = line == b"web\n"
        if online:
            import web
            command.extend(["--proxy-server=" + web.start(), "--disable-quic",
                            "--force-webrtc-ip-handling-policy=disable_non_proxied_udp"])
        control = Control(command, online)
        browser = control.browser
    else:
        browser = subprocess.Popen(command)
    try:
        deadline = time.monotonic() + 15
        for names in titles():
            if browser.poll() is not None or time.monotonic() > deadline:
                raise RuntimeError(f"Kiosk failed: {names!r}")
            if any(name.startswith(expected) for name in names):
                break
            time.sleep(.15)
        if line in (b"tab\n", b"web\n"):
            import display
            conn.settimeout(None)
            try:
                display.run(conn, stream, control)
            finally:
                if online and browser.poll() is None:
                    control.remember(control.pages())
            return
        conn.sendall(b"READY\n")
        conn.settimeout(None)
        while browser.poll() is None:
            if select.select([conn], [], [], .5)[0]:
                if stream.readline(16) != b"stop\n":
                    raise ValueError("Unexpected command")
                break
    finally:
        browser.terminate()
        browser.wait(timeout=10)


if os.getuid() != 1000:
    raise RuntimeError("Expected browser user")
with socket.socket(socket.AF_VSOCK, socket.SOCK_STREAM) as listener:
    listener.bind((socket.VMADDR_CID_ANY, 5042))
    listener.listen(1)
    listener.settimeout(25)
    conn, peer = listener.accept()
    with conn:
        if peer[0] != socket.VMADDR_CID_HOST:
            raise RuntimeError("Expected host CID")
        serve(conn)
