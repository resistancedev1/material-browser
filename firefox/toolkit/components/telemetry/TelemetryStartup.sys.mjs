/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

export function TelemetryStartup() {}

TelemetryStartup.prototype.QueryInterface = ChromeUtils.generateQI([
  "nsIObserver",
]);

TelemetryStartup.prototype.observe = function () {
  // Desktop Gecko chooses the extended recording default from the build channel.
  const pref = "toolkit.telemetry.enabled";
  Services.prefs.unlockPref(pref);
  try {
    Services.prefs.getDefaultBranch("").setBoolPref(pref, false);
  } finally {
    Services.prefs.lockPref(pref);
  }
  Services.telemetry.canRecordBase = false;
  Services.telemetry.canRecordExtended = false;
};
