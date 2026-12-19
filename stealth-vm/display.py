"""X11 display and input for a single Material tab."""
import ctypes as c
import select
import struct

WIDTH, HEIGHT, ROWS = 1024, 640, 16
STRIDE = WIDTH * 4
KEYS = {
    "Enter": "Return", "Backspace": "BackSpace", "Space": "space",
    "ShiftLeft": "Shift_L", "ShiftRight": "Shift_R", "ControlLeft": "Control_L",
    "ControlRight": "Control_R", "AltLeft": "Alt_L", "AltRight": "Alt_R",
    "PageUp": "Prior", "PageDown": "Next", "Minus": "minus", "Equal": "equal",
    "BracketLeft": "bracketleft", "BracketRight": "bracketright", "Quote": "apostrophe",
    "Semicolon": "semicolon", "Comma": "comma", "Period": "period", "Slash": "slash",
    "Backslash": "backslash", "Backquote": "grave",
}


class XImage(c.Structure):
    _fields_ = [(k, c.c_int) for k in ("width", "height", "offset", "format")] + [
        ("data", c.c_void_p)
    ] + [(k, c.c_int) for k in ("order", "unit", "bit_order", "pad", "depth", "stride", "bits")]


def capture(x, display, root, previous, activity=None):
    image = x.XGetImage(display, root, 0, 0, WIDTH, HEIGHT, c.c_ulong(-1), 2)
    if not image:
        raise RuntimeError("Cannot capture X11 screen")
    try:
        if image.contents.bits != 32 or image.contents.stride != STRIDE:
            raise RuntimeError("Unexpected X11 pixel format")
        pixels = c.string_at(image.contents.data, HEIGHT * STRIDE)
    finally:
        x.XDestroyImage(image)
    packet = bytearray()
    for y in range(0, HEIGHT, ROWS):
        band = pixels[y * STRIDE:(y + ROWS) * STRIDE]
        if previous.get(y) == band:
            continue
        previous[y] = band
        rgba = bytearray(b"\xff") * len(band)
        rgba[0::4], rgba[1::4], rgba[2::4] = band[2::4], band[1::4], band[0::4]
        packet.append(y // ROWS)
        packet.extend(rgba)
    if activity is not None:
        packet.append(activity)
    return struct.pack("<I", len(packet)) + packet


def run(conn, stream, control):
    x = c.CDLL("libX11.so.6")
    test = c.CDLL("libXtst.so.6")
    x.XOpenDisplay.restype = c.c_void_p
    x.XDefaultRootWindow.restype = c.c_ulong
    x.XGetImage.restype = c.POINTER(XImage)
    display = c.c_void_p(x.XOpenDisplay(None))
    if not display:
        raise RuntimeError("no display")
    root = c.c_ulong(x.XDefaultRootWindow(display))
    previous = {}
    pressed = set()
    try:
        while control.browser.poll() is None:
            ready = select.select([conn, control.reader], [], [], .5)[0]
            if control.reader in ready:
                control.read_events()
            while 0 in control.pending:
                control.next_message()
            if conn not in ready:
                continue
            fields = stream.readline(80).decode("ascii").split()
            if not fields or fields == ["stop"]:
                break
            if fields[0] == "rpc":
                control.reply(conn, stream, int(fields[1]))
                continue
            if fields in (["frame"], ["frame", "status"]):
                activity = None
                if len(fields) == 2:
                    activity = int(control.loading) | (int(bool(control.downloads)) << 1)
                conn.sendall(capture(x, display, root, previous, activity))
                continue
            if fields == ["reset"]:
                for kind, code in pressed:
                    button = test.XTestFakeButtonEvent if kind == "button" else test.XTestFakeKeyEvent
                    button(display, code, 0, 0)
                pressed.clear()
            elif fields[0] == "move":
                px, py = map(int, fields[1:])
                if 0 <= px < WIDTH and 0 <= py < HEIGHT:
                    test.XTestFakeMotionEvent(display, 0, px, py, 0)
            elif fields[0] in ("key", "button"):
                kind, name, down = fields
                if kind == "button":
                    action = test.XTestFakeButtonEvent
                    code = int(name)
                    if not 1 <= code <= 7:
                        continue
                else:
                    action = test.XTestFakeKeyEvent
                    symbol = KEYS.get(name, name.removeprefix("Arrow").removeprefix("Key").removeprefix("Digit"))
                    code = x.XKeysymToKeycode(display, x.XStringToKeysym(symbol.encode()))
                    if not code:
                        continue
                action(display, code, int(down), 0)
                (pressed.add if down == "1" else pressed.discard)((kind, code))
            x.XFlush(display)
    finally:
        x.XCloseDisplay(display)
