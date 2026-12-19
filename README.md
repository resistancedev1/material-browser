![Material Browser](./firefox/browser/branding/unofficial/default128.png)

[![Watchers](https://img.shields.io/github/watchers/resistancedev1/material-browser?style=flat&color=6750A4)](https://github.com/resistancedev1/material-browser/watchers)
[![Stars](https://img.shields.io/github/stars/resistancedev1/material-browser?style=flat&color=6750A4)](https://github.com/resistancedev1/material-browser/stargazers)
[![Forks](https://img.shields.io/github/forks/resistancedev1/material-browser?style=flat&color=6750A4)](https://github.com/resistancedev1/material-browser/forks)
[![Open issues](https://img.shields.io/github/issues/resistancedev1/material-browser?style=flat&color=6750A4)](https://github.com/resistancedev1/material-browser/issues)

**Material** is an independent fork of [Firefox Nightly](https://www.mozilla.org/firefox/channel/desktop/#nightly) for Macs with Apple silicon running macOS 13 or later.

Material creates its own profile on first launch. Choose **Import from Firefox** to copy bookmarks and browsing history, or **Start browsing** to start fresh. You can reopen the welcome screen at `about:welcome`.

See the [macOS build guide](macos/README.md) to build the app and create a drag-and-drop DMG.

### Stealth

Choose **☰ → Open Stealth** to open Chromium in a tab. Chromium runs inside an Alpine Linux virtual machine, separate from your regular Material tabs.

Stealth starts offline. Click the network indicator to connect through your Mac, a proxy, or a Tor bridge (Snowflake or obfs4).

Closing the tab shuts down the virtual machine. All routes share the same Chromium profile. Switching to Tor keeps your cookies, history and downloads. Stealth uses Chromium, so sites may still recognize you across sessions.

#### Profiles

Each Material profile has its own Stealth disk. You can save a snapshot of your Chromium profile, restore it later or use **Reset profile** to start fresh. Resetting the profile keeps your saved snapshot.

See the [Stealth guide](stealth-vm/README.md) (in Russian) for setup, storage and testing details.

### License

[Mozilla Public License 2.0](LICENSE). Firefox and bundled third-party components have their own [licensing notices](firefox/LICENSE) and [license texts](firefox/toolkit/content/licenses/). You can also read them at `about:license`.
