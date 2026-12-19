"""Start the packaged application twice with an empty, disposable macOS home."""
from pathlib import Path
import os
import plistlib
import subprocess
import sys
import tempfile

app = Path(sys.argv[1]).resolve()
info = plistlib.loads((app / 'Contents/Info.plist').read_bytes())
exe = app / 'Contents/MacOS' / info['CFBundleExecutable']
assert exe.name == 'Material'
subprocess.run(['codesign', '--verify', '--deep', '--strict', app], check=True)

with tempfile.TemporaryDirectory() as tmp:
    home = Path(tmp).resolve()
    # Avoid macOS adding a deny-delete ACL to its default Downloads directory.
    (home / 'Downloads').mkdir(mode=0o700)
    env = dict(os.environ, HOME=str(home), CFFIXED_USER_HOME=str(home),
               MOZ_CRASHREPORTER_DISABLE='1', XRE_PROFILE_PATH=str(home / 'foreign'))
    support = home / 'Library/Application Support'
    profile = support / 'Material Nightly/Profile'
    firefox = support / 'Firefox'
    for i in range(2):
        shot = home / f'launch-{i}.png'
        subprocess.run([exe, '--headless', '--screenshot', shot, 'data:text/html,Material'],
                       env=env, check=True, timeout=60)
        assert shot.stat().st_size and (profile / 'prefs.js').is_file()
        assert profile.stat().st_mode & 0o077 == 0
        assert not (home / 'foreign').exists()
        if not i:
            assert not firefox.exists()
            firefox.mkdir()
            (firefox / 'profiles.ini').write_text('[General]\nStartWithLastProfile=0\n')
            registry = (firefox / 'profiles.ini').stat().st_mtime_ns
            (profile / 'marker').write_text('keep')
        else:
            assert (firefox / 'profiles.ini').stat().st_mtime_ns == registry
            assert list(firefox.iterdir()) == [firefox / 'profiles.ini']
            assert (profile / 'marker').read_text() == 'keep'
    print('First launch, profile reuse and Firefox separation passed')
