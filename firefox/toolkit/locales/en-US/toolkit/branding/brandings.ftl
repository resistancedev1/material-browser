# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

## The following feature names must be treated as a brand.
##
## They cannot be:
## - Transliterated.
## - Translated.
##
## Declension should be avoided where possible, leaving the original
## brand unaltered in prominent UI positions.
##
## For further details, consult:
## https://mozilla-l10n.github.io/styleguides/mozilla_general/#brands-copyright-and-trademark

-monitor-brand-name = Monitor
-monitor-brand-short-name = Monitor
-mozmonitor-brand-name = Mozilla Monitor
-pocket-brand-name = Pocket
-mozilla-vpn-brand-name = Mozilla VPN
-profiler-brand-name = Profiler
-relay-brand-name = Relay
-relay-brand-short-name = Relay
-firefox-enterprise-brand-name = Enterprise
-thunderbird-brand-name = Mozilla Thunderbird
-thunderbird-brand-short-name = Thunderbird
-mdn-brand-name = MDN Web Docs
-yelp-brand-name = Yelp

##

# “Suggest” can be localized, “Firefox” must be treated as a brand
# and kept in English.
-firefox-suggest-brand-name = Address Suggestions

# ”Home" can be localized, “Firefox” must be treated as a brand
# and kept in English.
-firefox-home-brand-name = Start Page

# View" can be localized, “Firefox” must be treated as a brand
# and kept in English.
-firefoxview-brand-name = Tab Overview

# Experiments is the name for a page in Settings to allow users to learn about
# experimental and in-development features, and turn those features on and off.
# The "Labs" portion can be localized, “Firefox” must be treated as a brand
# and kept in English.
-firefoxlabs-brand-name = Experiments

-smart-window-brand-name =
    { $plural-form ->
        [true] Smart Windows
       *[false] Smart Window
    }

# “Account” can be localized, “Mozilla” must be treated as a brand,
# and kept in English.
-mozilla-account-brand-name =
    { $capitalization ->
        [sentence] Mozilla account
       *[title] Mozilla Account
    }
