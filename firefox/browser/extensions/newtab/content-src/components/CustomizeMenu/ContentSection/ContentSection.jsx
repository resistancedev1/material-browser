/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import React from "react";
import { ThemesManagementPanel } from "../ThemesManagementPanel/ThemesManagementPanel";
import { WallpaperCategories } from "../../WallpaperCategories/WallpaperCategories";
// `theme-picker` is imported lazily, so it may still be an undefined custom element
// when React renders it. In that state React sets props as attributes, and the lit
// `showLabels` boolean (default true) can't be turned off via an attribute — so set the
// property directly via a ref; lit preserves it across element upgrade.
function hideThemePickerLabels(el) {
  if (el) {
    el.showLabels = false;
  }
}

export class ContentSection extends React.PureComponent {
  constructor(props) {
    super(props);
    this.onPreferenceSelect = this.onPreferenceSelect.bind(this);

    // Refs are necessary for dynamically measuring drawer heights for slide animations
    this.topSitesDrawerRef = React.createRef();
  }

  onPreferenceSelect({ target }) {
    const value =
      target.nodeName === "MOZ-SELECT"
        ? parseInt(target.value, 10)
        : target.pressed;
    this.props.setPref(target.dataset.preference, value);
  }

  componentDidMount() {
    this.setDrawerMargins();
  }

  componentDidUpdate() {
    this.setDrawerMargins();
  }

  setDrawerMargins() {
    const drawerRef = this.topSitesDrawerRef.current;
    const isOpen = this.props.enabledSections.topSitesEnabled;
    if (drawerRef) {
      // Use measured height if valid, otherwise use a large fallback
      // since overflow:hidden on the parent safely hides the drawer
      let drawerHeight = drawerRef.offsetHeight || 100;

      if (isOpen) {
        drawerRef.style.marginTop = "";
      } else {
        drawerRef.style.marginTop = `-${drawerHeight + 3}px`;
      }
    }
  }

  render() {
    const {
      enabledSections,
      openPreferences,
      wallpapersUserEnabled,
      activeWallpaper,
      setPref,
      panelShowing,
      browserNovaEnabled,
      toggleThemesPanel,
      showThemesPanel,
      showWallpapersPanel,
      wallpapersPanelCategory,
      openWallpapersPanel,
      closeWallpapersPanel,
      wallpapersEnabled,
    } = this.props;
    const { topSitesEnabled, topSitesRowsCount } = enabledSections;
    return (
      <>
        <div className="home-section">
          {browserNovaEnabled && (
            <div className="appearance-section section">
              <h2 data-l10n-id="newtab-custom-appearance-section-title"></h2>
              <theme-picker
                ref={hideThemePickerLabels}
                layout="compact"
                installsource="about:newtab"
              ></theme-picker>
              <ThemesManagementPanel
                togglePanel={toggleThemesPanel}
                showPanel={showThemesPanel}
              />
            </div>
          )}
          {wallpapersEnabled && (
            <>
              <div className="wallpapers-section">
                <moz-toggle
                  id="wallpapers-toggle"
                  pressed={(wallpapersUserEnabled && !!activeWallpaper) || null}
                  ontoggle={this.onPreferenceSelect}
                  data-preference="newtabWallpapers.user.enabled"
                  data-event-source="WALLPAPERS"
                  data-l10n-id="newtab-wallpaper-toggle-title"
                />
                <WallpaperCategories
                  setPref={setPref}
                  activeWallpaper={activeWallpaper}
                  panelShowing={panelShowing}
                  showPanel={showWallpapersPanel}
                  activeCategory={wallpapersPanelCategory}
                  openPanel={openWallpapersPanel}
                  closePanel={closeWallpapersPanel}
                />
              </div>
            </>
          )}
          <div className="settings-toggles">
            <span className="divider" role="separator"></span>

            <div id="shortcuts-section" className="section">
              <moz-toggle
                id="shortcuts-toggle"
                pressed={topSitesEnabled || null}
                ontoggle={this.onPreferenceSelect}
                data-preference="feeds.topsites"
                data-event-source="TOP_SITES"
                data-l10n-id="newtab-custom-shortcuts-nova"
              >
                <div slot="nested">
                  <div className="more-info-top-wrapper">
                    <div
                      className="more-information"
                      ref={this.topSitesDrawerRef}
                    >
                      <moz-select
                        id="row-selector"
                        className="selector"
                        name="row-count"
                        data-preference="topSitesRows"
                        value={topSitesRowsCount}
                        aria-labelledby="custom-shortcuts-title"
                        onChange={this.onPreferenceSelect}
                        data-l10n-id="newtab-custom-row-description"
                        inputLayout="inline-end"
                      >
                        {[1, 2, 3, 4].map(num => (
                          <moz-option
                            key={num}
                            value={String(num)}
                            label={String(num)}
                          />
                        ))}
                      </moz-select>
                    </div>
                  </div>
                </div>
              </moz-toggle>
            </div>
          </div>
        </div>

        <div className="manage-settings-footer">
          <button
            id="settings-link"
            className="external-link"
            onClick={openPreferences}
            data-l10n-id="newtab-custom-settings"
          />
        </div>
      </>
    );
  }
}
