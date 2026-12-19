"""Package an already staged, standalone Material bundle for Finder."""
from pathlib import Path
import sys
import os
import subprocess
import tempfile
from ds_store import DSStore
import dmgbuild

app, artwork, output = (Path(arg).resolve() for arg in sys.argv[1:])
assert app.name == "Material.app" and app.is_dir()
dmgbuild.build_dmg(str(output), "Material", settings={
    "format": "UDZO",
    # Allow for EFI, filesystem metadata and fully expanded sparse VM disks.
    "size": "5g",
    "compression_level": 6,
    "files": [str(app)],
    "symlinks": {"Applications": "/Applications"},
    "window_rect": ((160, 130), (704, 432)),
    "icon_size": 116,
    "text_size": 14,
    "icon_locations": {"Material.app": (188, 241), "Applications": (516, 241)},
    "background": str(artwork / "background.png"),
    "icon": str(app / "Contents/Resources/firefox.icns"),
    "include_icon_view_settings": True,
    "include_list_view_settings": False,
})

# dmgbuild can finish even when ditto failed to copy a large image. Check the payload.
with tempfile.TemporaryDirectory() as mount:
    subprocess.run(["hdiutil", "attach", "-readonly", "-nobrowse", "-mountpoint", mount, output], check=True)
    try:
        volume = Path(mount)
        installed = volume / app.name
        if os.readlink(volume / "Applications") != "/Applications":
            raise ValueError("Invalid Applications alias")
        for source in app.rglob("*"):
            target = installed / source.relative_to(app)
            if source.is_file() and source.stat().st_size != target.stat().st_size:
                raise ValueError(f"Incomplete copy: {target}")
        for bundle in (installed, installed / "Contents/Resources/Material Stealth.app"):
            subprocess.run(["codesign", "--verify", "--deep", "--strict", bundle], check=True)
        with DSStore.open(str(volume / ".DS_Store"), "r") as store:
            if store[app.name]["Iloc"] != (188, 241) or store["Applications"]["Iloc"] != (516, 241):
                raise ValueError("Unexpected Finder icon layout")
            if store["."]["icvp"]["backgroundType"] != 2 or not (volume / ".background.tiff").exists():
                raise ValueError("Missing Finder background")
    finally:
        subprocess.run(["hdiutil", "detach", mount], check=True)
