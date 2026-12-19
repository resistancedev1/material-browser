# Material for macOS

Material runs on Apple silicon with macOS 13 or later. Quit Material, open the disk image, then drag Material into Applications. Eject the image and launch Material from Applications. Stealth is included.

A new profile opens the interactive welcome screen once. The logo follows your pointer. Choose **Start browsing** to continue. Open `about:welcome` to see it again.

To copy data, quit Firefox and choose **Import from Firefox**. Select a profile from `~/Library/Application Support/Firefox/Profiles`, then choose bookmarks, browsing history, or both. Web bookmarks appear under **Bookmarks Menu → Firefox**. The import adds data to the current Material profile. Running it again can create duplicates. Passwords, cookies, extensions and settings stay in Firefox.

## Browser data

Open Material from Applications. The launcher creates `~/Library/Application Support/Material Nightly/Profile` for the current macOS user if it is missing. This is the same directory used by earlier builds launched through `Material.command`. Existing data stays in place. Profiles created by a previous build under Firefox are not imported automatically.

The launcher sets a separate Gecko profile registry and remoting name. Explicit profile arguments are still supported for testing. Use the app's `Contents/MacOS/Material` entry point when launching from the command line. The internal `firefox` executable bypasses this setup.

## Build the disk image

Use an Apple silicon Mac with an APFS working directory, Xcode Command Line Tools, Python 3 with pip, and the [Firefox build prerequisites](https://firefox-source-docs.mozilla.org/setup/macos_build.html). Use Python 3.9 or later for [Stealth](../stealth-vm/README.md). The first build downloads dependencies and starts a temporary Alpine Linux VM.

From the root of this repository, set up the Firefox build environment and build Material.

```sh
cd firefox
./mach bootstrap
./mach build
cd ..
./macos/build-dmg
```

Choose the desktop Firefox target in bootstrap. For an artifact build, use the desktop artifact target with `ac_add_options --enable-artifact-builds` in your local `firefox/mozconfig`. Artifact builds need compatible prebuilt Firefox binaries. If the fork revision has no matching artifacts, use the full desktop build instead. The local mozconfig stays out of Git.

The script stages the browser, builds Stealth, installs Python packaging tools in a temporary directory, and checks the mounted image. It produces `Material-<version>-arm64-Installer.dmg` in the repository root. The app is signed ad hoc and the image is not notarized.

## Build the optional package installer

After building Firefox, run

```sh
(cd firefox && ./mach package)
./macos/build-installer
```

The script uses the standalone application in `firefox/obj-*/dist/firefox/Material.app`. Repeat the Firefox packaging step after changes to the browser. The development bundle in `dist/Material.app` contains links to the source tree.

The output is `Material-<version>-arm64.pkg`. This local package is unsigned.

## Check the package without installing

```sh
dir=$(mktemp -d)
pkgutil --expand-full Material-164.0a1-arm64.pkg "$dir/expanded"
python3 macos/test-launch.py "$dir/expanded/Material.pkg/Payload/Material.app"
```

The test uses a disposable home directory, checks two launches and verifies that the simulated Firefox registry is unchanged.
