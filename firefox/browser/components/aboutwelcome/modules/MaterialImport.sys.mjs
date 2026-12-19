/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { PlacesUtils } from "resource://gre/modules/PlacesUtils.sys.mjs";
import { Sqlite } from "resource://gre/modules/Sqlite.sys.mjs";

// Only accept a profile discovered by the parent, never a path from content.
async function sources() {
  const profiles = new Map();
  if (Services.appinfo.OS !== "Darwin") {
    return profiles;
  }
  const root = Services.dirsvc.get("ULibDir", Ci.nsIFile);
  for (const part of ["Application Support", "Firefox", "Profiles"]) {
    root.append(part);
  }
  if (!(await IOUtils.exists(root.path))) {
    return profiles;
  }
  const current = Services.dirsvc.get("ProfD", Ci.nsIFile);
  for (const dir of root.directoryEntries) {
    if (dir.isSymlink() || !dir.isDirectory() || dir.equals(current)) {
      continue;
    }
    const db = dir.clone();
    db.append("places.sqlite");
    if (db.exists() && !db.isSymlink() && db.isFile()) {
      profiles.set(dir.leafName, db.path);
    }
  }
  return profiles;
}

async function copyBookmarks(db) {
  const bm = PlacesUtils.bookmarks;
  const rows = await db.execute(`
    SELECT b.id, b.parent, b.type, b.title, b.guid, p.url
    FROM moz_bookmarks b LEFT JOIN moz_places p ON b.fk = p.id
    ORDER BY b.parent, b.position`);
  const folders = new Map();
  const roots = new Map([
    [bm.toolbarGuid, "Bookmarks Toolbar"],
    [bm.menuGuid, "Bookmarks Menu"],
    [bm.unfiledGuid, "Other Bookmarks"],
    [bm.mobileGuid, "Mobile Bookmarks"],
  ]);
  const children = [];
  const entries = [];
  for (const row of rows) {
    const get = key => row.getResultByName(key);
    const type = get("type");
    const item = { type, title: get("title") || "" };
    if (type === bm.TYPE_FOLDER) {
      item.children = [];
      folders.set(get("id"), item);
      if (roots.has(get("guid"))) {
        item.title = roots.get(get("guid"));
        children.push(item);
        continue;
      }
    } else if (type === bm.TYPE_BOOKMARK) {
      item.url = get("url");
      if (!/^(https?|ftp):\/\//i.test(item.url)) {
        continue;
      }
    } else if (type !== bm.TYPE_SEPARATOR) {
      continue;
    } else {
      delete item.title;
    }
    entries.push([get("parent"), item]);
  }
  // Moved folders can have a higher ID than their children.
  for (const [parent, item] of entries) {
    if (folders.has(parent)) {
      folders.get(parent).children.push(item);
    }
  }
  const groups = children.filter(group => group.children.length);
  if (!groups.length) {
    return 0;
  }
  const items = await bm.insertTree(
    {
      guid: bm.menuGuid,
      children: [{ type: bm.TYPE_FOLDER, title: "Firefox", children: groups }],
    },
    { fixupOrSkipInvalidEntries: true }
  );
  return items.filter(item => item.type === bm.TYPE_BOOKMARK).length;
}

async function copyHistory(db) {
  let after = 0;
  let count = 0;
  while (true) {
    const rows = await db.execute(`
      SELECT v.id, v.visit_date, p.url, p.title
      FROM moz_historyvisits v JOIN moz_places p ON p.id = v.place_id
      WHERE v.id > :after AND v.visit_date > 0 AND v.visit_type IN (1,2,3,5,6)
        AND (p.url LIKE :https OR p.url LIKE :http)
      ORDER BY v.id LIMIT 500`, { after, https: "https://%", http: "http://%" });
    if (!rows.length) {
      return count;
    }
    const pages = rows.map(row => {
      after = row.getResultByName("id");
      const date = new Date(Math.min(Date.now(), row.getResultByName("visit_date") / 1000));
      return {
        url: row.getResultByName("url"),
        title: row.getResultByName("title") || "",
        visits: [{ date, transition: PlacesUtils.history.TRANSITIONS.LINK }],
      };
    });
    await PlacesUtils.history.insertMany(pages, () => count++);
  }
}

let importing = false;
export const MaterialImport = {
  async profiles() {
    return [...(await sources()).keys()].sort();
  },

  async copy({ name, bookmarks, history }) {
    if (importing || (!bookmarks && !history)) {
      return null;
    }
    importing = true;
    try {
      const path = (await sources()).get(name);
      if (!path) {
        return null;
      }
      const db = await Sqlite.openConnection({
        path,
        readOnly: true,
        ignoreLockingMode: true,
      });
      try {
        return {
          bookmarks: bookmarks ? await copyBookmarks(db) : 0,
          history: history ? await copyHistory(db) : 0,
        };
      } finally {
        await db.close();
      }
    } finally {
      importing = false;
    }
  },
};
