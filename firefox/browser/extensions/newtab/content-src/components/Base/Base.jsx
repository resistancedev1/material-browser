/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import { actionCreators as ac, actionTypes as at } from "common/Actions.mjs";
import { ConfirmDialog } from "content-src/components/ConfirmDialog/ConfirmDialog";
import { connect } from "react-redux";
import { ErrorBoundary } from "content-src/components/ErrorBoundary/ErrorBoundary";
import { CustomizeMenu } from "content-src/components/CustomizeMenu/CustomizeMenu";
import {
  CUSTOMIZE_PANEL_SOURCES,
  CUSTOMIZE_SUBPANELS,
} from "content-src/lib/constants";
import React from "react";
import { Search } from "content-src/components/Search/Search";
import { TopSites } from "content-src/components/TopSites/TopSites";
import { Logo } from "content-src/components/Logo/Logo";
const CLOSED_SUBPANELS = {
  activeSubpanel: null,
  wallpapersPanelCategory: null,
};

export function _Base(props) {
  return props.App.initialized ? (
    <ErrorBoundary className="base-content-fallback">
      <BaseContent {...props} />
    </ErrorBoundary>
  ) : null;
}

export class BaseContent extends React.PureComponent {
  constructor(props) {
    super(props);
    this.openPreferences = this.openPreferences.bind(this);
    this.openCustomizationMenu = this.openCustomizationMenu.bind(this);
    this.openFromCustomizeButton = this.openFromCustomizeButton.bind(this);
    this.closeCustomizationMenu = this.closeCustomizationMenu.bind(this);
    this.setPref = this.setPref.bind(this);
    this.updateWallpaper = this.updateWallpaper.bind(this);
    this.prefersDarkQuery = null;
    this.handleColorModeChange = this.handleColorModeChange.bind(this);
    this.toggleThemesPanel = this.toggleThemesPanel.bind(this);
    this.openWallpapersPanel = this.openWallpapersPanel.bind(this);
    this.closeWallpapersPanel = this.closeWallpapersPanel.bind(this);
    this.closeSubpanels = this.closeSubpanels.bind(this);
    this.state = {
      fixedSearch: false,
      colorMode: "",
      ...CLOSED_SUBPANELS,
    };
    this.attachSearchSentinel = this.attachSearchSentinel.bind(this);
    this.onSearchSentinelIntersect = this.onSearchSentinelIntersect.bind(this);
  }

  attachSearchSentinel(el) {
    if (this.searchStickyObserver) {
      this.searchStickyObserver.disconnect();
      this.searchStickyObserver = null;
    }
    if (el) {
      this.searchStickyObserver = new IntersectionObserver(
        this.onSearchSentinelIntersect,
        { threshold: 0 }
      );
      this.searchStickyObserver.observe(el);
    } else if (this.state.fixedSearch) {
      this.setState({ fixedSearch: false });
    }
  }

  onSearchSentinelIntersect(entries) {
    const entry = entries[entries.length - 1];
    const stuck = !entry.isIntersecting && entry.boundingClientRect.top < 0;
    if (stuck !== this.state.fixedSearch) {
      this.setState({ fixedSearch: stuck });
    }
  }

  componentDidMount() {
    this.applyBodyClasses();
    const prefs = this.props.Prefs.values;
    // @nova-cleanup(remove-conditional): Nova is always on; delete this const and collapse every novaEnabled branch below.
    const novaEnabled = true;
    const wallpapersEnabled = prefs["newtabWallpapers.enabled"];
    const wallpapersUserEnabled = prefs["newtabWallpapers.user.enabled"];

    // track change event to dark/light mode
    this.prefersDarkQuery = globalThis.matchMedia(
      "(prefers-color-scheme: dark)"
    );

    this.prefersDarkQuery.addEventListener(
      "change",
      this.handleColorModeChange
    );
    this.handleColorModeChange();
    const isWallpaperVisible = novaEnabled
      ? wallpapersEnabled && wallpapersUserEnabled
      : wallpapersEnabled;
    if (isWallpaperVisible) {
      this.updateWallpaper();
    }

    this._onHashChange = () => {
      const hash = globalThis.location?.hash || "";
      const [route, query] = hash.split("?");
      const source =
        new URLSearchParams(query).get("source") ===
        CUSTOMIZE_PANEL_SOURCES.SETTINGS
          ? CUSTOMIZE_PANEL_SOURCES.SETTINGS
          : CUSTOMIZE_PANEL_SOURCES.EXTERNAL_LINK;

      if (route === "#customize") {
        this.openCustomizationMenu(source);
      } else if (this.props.App.customizeMenuVisible) {
        this.closeCustomizationMenu();
      }

      if (route === "#customize" && query !== undefined) {
        // Drop the query once read, so going back to this page or opening a
        // bookmark of it isn't recorded as another Settings open.
        globalThis.history.replaceState(globalThis.history.state, "", route);
      }
    };

    // Using the Performance API to detect page reload vs fresh navigation.
    // Only open customize menu on fresh navigation, not on page refresh.
    // See: https://developer.mozilla.org/en-US/docs/Web/API/Performance/getEntriesByType
    // See: https://developer.mozilla.org/en-US/docs/Web/API/PerformanceEntry/entryType#navigation
    // See: https://developer.mozilla.org/en-US/docs/Web/API/PerformanceNavigationTiming/type
    const isReload =
      globalThis.performance?.getEntriesByType("navigation")[0]?.type ===
      "reload";

    if (!isReload) {
      this._onHashChange();
    }

    globalThis.addEventListener("hashchange", this._onHashChange);
  }

  componentDidUpdate(prevProps) {
    this.applyBodyClasses();
    const prefs = this.props.Prefs.values;

    // @nova-cleanup(remove-conditional): Nova is always on; delete this const and collapse every novaEnabled branch below.
    const novaEnabled = true;
    const wallpapersEnabled = prefs["newtabWallpapers.enabled"];
    const wallpapersUserEnabled = prefs["newtabWallpapers.user.enabled"];
    // Previous values of the wallpaper prefs, used to compare against the
    // current values and detect what changed since the last render.
    // @nova-cleanup(remove-conditional): Nova is always on; delete this const and collapse every novaEnabled branch below.
    const prevNovaEnabled = true;
    const prevWallpapersEnabled =
      prevProps.Prefs.values["newtabWallpapers.enabled"];
    const prevWallpapersUserEnabled =
      prevProps.Prefs.values["newtabWallpapers.user.enabled"];

    const isWallpaperActive = novaEnabled
      ? wallpapersEnabled && wallpapersUserEnabled
      : wallpapersEnabled;
    // This checks if the wallpaper was active before this update so that we can
    // detect when it just turned off and clear it from the background.
    const wasWallpaperActive = prevNovaEnabled
      ? prevWallpapersEnabled && prevWallpapersUserEnabled
      : prevWallpapersEnabled;

    if (isWallpaperActive) {
      // destructure current and previous props with fallbacks
      // (preventing undefined errors)
      const {
        Wallpapers: { uploadedWallpaper = null, wallpaperList = null } = {},
      } = this.props;

      const {
        Wallpapers: {
          uploadedWallpaper: prevUploadedWallpaper = null,
          wallpaperList: prevWallpaperList = null,
        } = {},
        Prefs: { values: prevPrefs = {} } = {},
      } = prevProps;

      const selectedWallpaper = prefs["newtabWallpapers.wallpaper"];
      const prevSelectedWallpaper = prevPrefs["newtabWallpapers.wallpaper"];
      const initialWallpaper = prefs["newtabWallpapers.initialWallpaper"];
      const prevInitialWallpaper =
        prevPrefs["newtabWallpapers.initialWallpaper"];
      const uploadedWallpaperTheme =
        prefs["newtabWallpapers.customWallpaper.theme"];
      const prevUploadedWallpaperTheme =
        prevPrefs["newtabWallpapers.customWallpaper.theme"];
      const uploadedWallpaperPosition =
        prefs["newtabWallpapers.customWallpaper.position"];
      const prevUploadedWallpaperPosition =
        prevPrefs["newtabWallpapers.customWallpaper.position"];

      // don't update wallpaper unless the wallpaper is being changed.
      if (
        !wasWallpaperActive || // the wallpaper wasn't active last render but is now, meaning it was just enabled, force an apply even if nothing else changed
        selectedWallpaper !== prevSelectedWallpaper || // selecting a new wallpaper
        initialWallpaper !== prevInitialWallpaper || // experiment sets initial wallpaper
        uploadedWallpaper !== prevUploadedWallpaper || // uploading a new wallpaper
        wallpaperList !== prevWallpaperList || // remote settings wallpaper list updates
        this.props.App.isForStartupCache.Wallpaper !==
          prevProps.App.isForStartupCache.Wallpaper || // Startup cached page wallpaper is updating
        uploadedWallpaperTheme !== prevUploadedWallpaperTheme ||
        uploadedWallpaperPosition !== prevUploadedWallpaperPosition
      ) {
        this.updateWallpaper();
      }
    } else if (wasWallpaperActive) {
      // The wallpaper was active last render but isn't anymore, meaning it was just turned off — clear it from the background
      this.updateWallpaper();
    }
  }

  handleColorModeChange() {
    const colorMode = this.prefersDarkQuery?.matches ? "dark" : "light";
    if (colorMode !== this.state.colorMode) {
      this.setState({ colorMode });
      this.updateWallpaper();
    }
  }

  componentWillUnmount() {
    this.prefersDarkQuery?.removeEventListener(
      "change",
      this.handleColorModeChange
    );
    if (this._onHashChange) {
      globalThis.removeEventListener("hashchange", this._onHashChange);
    }
    if (this.searchStickyObserver) {
      this.searchStickyObserver.disconnect();
      this.searchStickyObserver = null;
    }
  }

  openPreferences() {
    this.props.dispatch(ac.OnlyToMain({ type: at.SETTINGS_OPEN }));
  }

  openCustomizationMenu(source) {
    this.props.dispatch({ type: at.SHOW_PERSONALIZE, data: { source } });
  }

  openFromCustomizeButton() {
    this.openCustomizationMenu(CUSTOMIZE_PANEL_SOURCES.CUSTOMIZE_BUTTON);
  }

  closeCustomizationMenu() {
    if (this.props.App.customizeMenuVisible) {
      this.props.dispatch({ type: at.HIDE_PERSONALIZE });
    }
  }

  setPref(pref, value) {
    this.props.dispatch(ac.SetPref(pref, value));
  }

  applyBodyClasses() {
    const { body } = this.props.document;

    if (!body) {
      return;
    }

    if (!body.classList.contains("activity-stream")) {
      body.classList.add("activity-stream");
    }
  }

  // The saved image the page is showing, used to read its attribution.
  appliedSavedWallpaper() {
    const { customWallpapers } = this.props.Wallpapers;
    const filename =
      this.props.Prefs.values["newtabWallpapers.customWallpaper.uuid"];
    if (!filename) {
      return null;
    }
    return customWallpapers?.find(wallpaper => wallpaper.filename === filename);
  }

  renderWallpaperAttribution() {
    const { wallpaperList } = this.props.Wallpapers;
    const activeWallpaper =
      this.props.Prefs.values[`newtabWallpapers.wallpaper`] ||
      this.props.Prefs.values[`newtabWallpapers.initialWallpaper`];
    const attribution =
      activeWallpaper === "custom"
        ? this.appliedSavedWallpaper()?.attribution
        : wallpaperList.find(wp => wp.title === activeWallpaper)?.attribution;
    // make sure a wallpaper is selected and that the attribution also exists
    if (!attribution) {
      return null;
    }

    const { name: authorDetails, webpage } = attribution;
    if (activeWallpaper && authorDetails?.url && webpage?.url) {
      return (
        <p
          className={`wallpaper-attribution`}
          key={authorDetails.string}
          data-l10n-id="newtab-wallpaper-attribution"
          data-l10n-args={JSON.stringify({
            author_string: authorDetails.string,
            author_url: authorDetails.url,
            webpage_string: webpage.string,
            webpage_url: webpage.url,
          })}
        >
          <a data-l10n-name="name-link" href={authorDetails.url}>
            {authorDetails.string}
          </a>
          <a data-l10n-name="webpage-link" href={webpage.url}>
            {webpage.string}
          </a>
        </p>
      );
    }
    return null;
  }

  async updateWallpaper() {
    const prefs = this.props.Prefs.values;
    // Bump every call so a newer selection supersedes an in-flight decode.
    const applyToken = this.nextWallpaperToken();
    // @nova-cleanup(remove-conditional): Nova is always on; delete this const and collapse every novaEnabled branch below.
    const novaEnabled = true;
    const wallpapersEnabled = prefs["newtabWallpapers.enabled"];
    const wallpapersUserEnabled = prefs["newtabWallpapers.user.enabled"];
    const isWallpaperVisible = novaEnabled
      ? wallpapersEnabled && wallpapersUserEnabled
      : wallpapersEnabled;
    const selectedWallpaper = isWallpaperVisible
      ? prefs["newtabWallpapers.wallpaper"] ||
        prefs["newtabWallpapers.initialWallpaper"]
      : null;
    const { wallpaperList, uploadedWallpaper: uploadedWallpaperUrl } =
      this.props.Wallpapers;
    const uploadedWallpaperTheme =
      prefs["newtabWallpapers.customWallpaper.theme"];
    // Uuse this.prefersDarkQuery since this.state.colorMode can be undefined when this is called
    const colorMode = this.prefersDarkQuery?.matches ? "dark" : "light";
    let url = "";
    let color = "transparent";
    let newTheme = colorMode;
    let backgroundPosition = "center";

    // if no selected wallpaper fallback to browser/theme styles
    if (!selectedWallpaper) {
      global.document?.body.style.removeProperty("--newtab-wallpaper");
      global.document?.body.style.removeProperty("--newtab-wallpaper-color");
      global.document?.body.style.removeProperty(
        "--newtab-wallpaper-backgroundPosition"
      );
      global.document?.documentElement.classList.remove(
        "lightWallpaper",
        "darkWallpaper"
      );
      return;
    }

    // Keep the current background until the custom wallpaper's URL hydrates.
    if (selectedWallpaper === "custom" && !uploadedWallpaperUrl) {
      return;
    }

    // uploaded wallpaper
    if (selectedWallpaper === "custom" && uploadedWallpaperUrl) {
      url = uploadedWallpaperUrl;
      color = "transparent";
      // Nobody picks a position. An upload is centered, and a saved Firefox
      // wallpaper keeps the crop it shipped with through this pref.
      backgroundPosition =
        prefs["newtabWallpapers.customWallpaper.position"] || "center";
      newTheme = uploadedWallpaperTheme || colorMode;
    } else if (wallpaperList) {
      const wallpaper = wallpaperList.find(
        wp => wp.title === selectedWallpaper
      );
      // solid color picker
      if (selectedWallpaper.includes("solid-color-picker")) {
        const regexRGB = /#([a-fA-F0-9]{6})/;
        const hex = selectedWallpaper.match(regexRGB)?.[0];
        url = "";
        color = hex;
        const rgbColors = this.getRGBColors(hex);
        newTheme = this.isWallpaperColorDark(rgbColors) ? "dark" : "light";
        // standard wallpaper & solid colors
      } else if (selectedWallpaper) {
        url = wallpaper?.wallpaperUrl || "";
        backgroundPosition = wallpaper?.background_position || "center";
        color = wallpaper?.solid_color || "transparent";
        newTheme = wallpaper?.theme || colorMode;
        // if a solid color, determine if dark or light
        if (wallpaper?.solid_color) {
          const rgbColors = this.getRGBColors(wallpaper.solid_color);
          const isColorDark = this.isWallpaperColorDark(rgbColors);
          newTheme = isColorDark ? "dark" : "light";
        }
      }
    }

    // Decode a replacement before swapping so the current wallpaper stays up
    // until it's ready; initial renders (nothing painted) apply synchronously.
    if (
      selectedWallpaper === "custom" &&
      url &&
      global.document?.body.style.getPropertyValue("--newtab-wallpaper") &&
      !(await this.decodeWallpaper(url, applyToken))
    ) {
      return;
    }

    global.document?.body.style.setProperty(
      "--newtab-wallpaper",
      `url(${url})`
    );
    global.document?.body.style.setProperty(
      "--newtab-wallpaper-backgroundPosition",
      backgroundPosition
    );
    global.document?.body.style.setProperty(
      "--newtab-wallpaper-color",
      color || "transparent"
    );

    global.document?.documentElement.classList.remove(
      "lightWallpaper",
      "darkWallpaper"
    );
    global.document?.documentElement.classList.add(
      newTheme === "dark" ? "darkWallpaper" : "lightWallpaper"
    );
  }

  // Monotonic token to detect if a newer updateWallpaper ran mid-decode.
  nextWallpaperToken() {
    this._wallpaperApplyToken = (this._wallpaperApplyToken ?? 0) + 1;
    return this._wallpaperApplyToken;
  }

  // Returns false if decode fails or a newer update supersedes this one, so the
  // current wallpaper stays painted.
  async decodeWallpaper(url, applyToken) {
    try {
      const image = new global.Image();
      image.src = url;
      await image.decode();
    } catch {
      return false;
    }
    return applyToken === this._wallpaperApplyToken;
  }

  getRGBColors(input) {
    if (input.length !== 7) {
      return [];
    }

    const r = parseInt(input.substr(1, 2), 16);
    const g = parseInt(input.substr(3, 2), 16);
    const b = parseInt(input.substr(5, 2), 16);

    return [r, g, b];
  }

  isWallpaperColorDark([r, g, b]) {
    return 0.2125 * r + 0.7154 * g + 0.0721 * b <= 110;
  }

  toggleSubpanel(id) {
    this.setState(prevState => ({
      activeSubpanel: prevState.activeSubpanel === id ? null : id,
    }));
  }

  toggleThemesPanel() {
    this.toggleSubpanel(CUSTOMIZE_SUBPANELS.THEMES);
  }

  openWallpapersPanel(categoryId) {
    this.setState({
      activeSubpanel: CUSTOMIZE_SUBPANELS.WALLPAPERS,
      wallpapersPanelCategory: categoryId,
    });
  }

  // Keeps wallpapersPanelCategory so the heading and wallpaper list stay
  // populated while the subpanel slides out. The next open overwrites it.
  closeWallpapersPanel() {
    this.setState(prevState =>
      prevState.activeSubpanel === CUSTOMIZE_SUBPANELS.WALLPAPERS
        ? { activeSubpanel: null }
        : null
    );
  }

  closeSubpanels() {
    this.setState(CLOSED_SUBPANELS);
  }

  render() {
    const { App, Prefs, dispatch } = this.props;
    const prefs = Prefs.values;
    const wallpapersEnabled = prefs["newtabWallpapers.enabled"];
    const wallpapersUserEnabled = prefs["newtabWallpapers.user.enabled"];
    const topSitesEnabled = prefs["feeds.topsites"];
    const showLogo = !prefs.hideLogo && (prefs.showSearch || topSitesEnabled);

    return (
      <div
        className={
          this.state.fixedSearch
            ? "nova-outer-wrapper stuck-search"
            : "nova-outer-wrapper"
        }
      >
        <div className="container nova-enabled logo-in-content">
          <main className="content-main">
            <div className="content">
              {showLogo && <Logo />}
              {prefs.showSearch && (
                <>
                  <div
                    className="sticky-search-sentinel"
                    ref={this.attachSearchSentinel}
                    aria-hidden="true"
                  />
                  <ErrorBoundary>
                    <Search />
                  </ErrorBoundary>
                </>
              )}
              {topSitesEnabled && (
                <ErrorBoundary>
                  <TopSites />
                </ErrorBoundary>
              )}
            </div>
            {wallpapersEnabled &&
              wallpapersUserEnabled &&
              this.renderWallpaperAttribution()}
          </main>
        </div>
        <ConfirmDialog />
        <menu className="personalizeButtonWrapper nova-enabled">
          <CustomizeMenu
            onClose={this.closeCustomizationMenu}
            onOpen={this.openFromCustomizeButton}
            openPreferences={this.openPreferences}
            setPref={this.setPref}
            enabledSections={{
              topSitesEnabled,
              topSitesRowsCount: prefs.topSitesRows,
            }}
            wallpapersEnabled={wallpapersEnabled}
            wallpapersUserEnabled={wallpapersUserEnabled}
            activeWallpaper={
              prefs["newtabWallpapers.wallpaper"] ||
              prefs["newtabWallpapers.initialWallpaper"]
            }
            showing={App.customizeMenuVisible}
            activeSubpanel={this.state.activeSubpanel}
            toggleThemesPanel={this.toggleThemesPanel}
            wallpapersPanelCategory={this.state.wallpapersPanelCategory}
            openWallpapersPanel={this.openWallpapersPanel}
            closeWallpapersPanel={this.closeWallpapersPanel}
            closeSubpanels={this.closeSubpanels}
            dispatch={dispatch}
          />
        </menu>
      </div>
    );
  }
}

BaseContent.defaultProps = {
  document: global.document,
};

export const Base = connect(({ App, Prefs, Wallpapers }) => ({
  App,
  Prefs,
  Wallpapers,
}))(_Base);
