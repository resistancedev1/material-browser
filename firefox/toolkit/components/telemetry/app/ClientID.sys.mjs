/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Must match ID in TelemetryUtils
const CANARY_CLIENT_ID = "c0ffeec0-ffee-c0ff-eec0-ffeec0ffeec0";
const CANARY_PROFILE_GROUP_ID = "decafdec-afde-cafd-ecaf-decafdecafde";
const CANARY_USAGE_PROFILE_ID = "beefbeef-beef-beef-beef-beeefbeefbee";
const CANARY_USAGE_PROFILE_GROUP_ID = "b0bacafe-b0ba-cafe-b0ba-cafeb0bacafe";

// Keep the API for callers that require UUIDs, without reading or creating
// per-profile identifiers or writing datareporting/state.json.
export var ClientID = Object.freeze({
  async getClientID() {
    return CANARY_CLIENT_ID;
  },
  async getProfileGroupID() {
    return CANARY_PROFILE_GROUP_ID;
  },
  async getUsageProfileID() {
    return CANARY_USAGE_PROFILE_ID;
  },
  async getUsageProfileGroupID() {
    return CANARY_USAGE_PROFILE_GROUP_ID;
  },
  getCachedClientID() {
    return CANARY_CLIENT_ID;
  },
  getCachedProfileGroupID() {
    return CANARY_PROFILE_GROUP_ID;
  },
  getCachedUsageProfileID() {
    return CANARY_USAGE_PROFILE_ID;
  },
  getCachedUsageProfileGroupID() {
    return CANARY_USAGE_PROFILE_GROUP_ID;
  },
  async getClientIdHash() {
    const bytes = new TextEncoder().encode(CANARY_CLIENT_ID);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return new Uint8Array(digest).toHex();
  },
  async setCanaryIdentifiers() {
    return CANARY_CLIENT_ID;
  },
  async setCanaryUsageProfileIdentifiers() {
    return CANARY_USAGE_PROFILE_ID;
  },
  async setProfileGroupID() {},
  async setUsageProfileID() {},
  async setUsageProfileGroupID() {},
  async resetIdentifiers() {},
  async resetUsageProfileIdentifiers() {},
  async _reset() {},
});
