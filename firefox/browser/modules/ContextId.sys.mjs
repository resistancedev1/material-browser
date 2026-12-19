/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Contextual services have no per-profile identifier in this build.
export class _ContextId extends EventTarget {
  async request() {
    return this.requestSynchronously();
  }

  requestSynchronously() {
    return "{00000000-0000-0000-0000-000000000000}";
  }

  get rotationEnabled() {
    return false;
  }

  async forceRotation() {}
}

export const ContextId = new _ContextId();
