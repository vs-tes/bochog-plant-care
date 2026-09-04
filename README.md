# Bochog Plant Care

A private plant-care and watering app. It runs in the browser on an iPhone (and any computer). There is **no Apple fee** — this is a web app, not an App Store app.

Plant photos, watering dates, and notes stay **on this device** (IndexedDB). They are not stored in the git repository.

## Features

- Separate **Plant Type** (category) and **Plant Name**
- Built-in types: Dracaenas, Hoyas, Peperomias, Philodendrons, Pothos, Sansevierias, Succulents, Ferns, Staghorn Ferns, Ficus, Calathea / Maranta, Orchids, Peace Lily, Spider Plants, Syngonium, plus Miscellaneous Houseplants
- Custom plant types
- Offline care guides (seasonal watering, light, humidity, soil, pests, pet safety, and more)
- Watering, fertilizing, and repot schedules with a care log
- Status: healthy, due soon, water now, overdue
- Grouped by room, search, clone, and water several plants at once
- Manual plant order (Move Up / Move Down)
- Sticky toolbar: Back, Edit, Clone, Settings, Add Plant
- Light and dark theme
- Add to iPhone Home Screen so it feels like a normal app

## Installation

You only need a current browser. No npm install and no Python packages.

1. Clone this repository (or copy the folder).
2. From the project folder, start a local server:

```bash
python3 -m http.server 8787 --bind 0.0.0.0
```

3. Open `http://localhost:8787` on this computer.

On an iPhone on the same Wi-Fi: open `http://YOUR-MAC-IP:8787` in Safari.

### Add to iPhone Home Screen

1. Open the site in **Safari** (not Chrome).
2. Tap Share → **Add to Home Screen**.
3. Open Bochog from the new icon.

Apple charges $99/year only to publish a native app on the App Store. Home Screen web apps do not need that.

## Usage

- **Add Plant** creates a plant with a type, name, photo, room, and care schedule.
- The **Save** button in the top toolbar and the **Save** button at the bottom of a form do the same thing.
- Open a plant to mark it watered, fertilized, or repotted, and to read the offline care guide for its type.
- Use **↑ / ↓** on the home list to change order. The order is stored on the device and kept after restart.
- **Settings → Export backup** downloads a JSON file of plants, photos, and logs. **Import backup** replaces data on this device.
- After updating from an older version, Settings shows a **migration report** if any plants could not be matched confidently (those are placed in Miscellaneous Houseplants).

## Screenshots

Add device screenshots here when you publish the repo:

- Home list with rooms and watering status
- Plant detail with care guide
- Add / Edit plant form (Plant Type + Plant Name)
- Settings (theme, backup, custom types)

Place images in `screenshots/` (that folder is for docs only; user databases do not belong there).

## Project structure

```
bochog-plant-care/
  index.html              App shell and sticky toolbar
  styles.css              Layout and theme
  app.js                  Screens, forms, and navigation
  db.js                   IndexedDB user data (sync-ready records)
  migrate.js              Safe upgrade from older plant records
  knowledge.js            Knowledge catalog loader
  knowledge/catalog.json  Offline plant-care database
  sw.js                   Offline cache
  manifest.webmanifest    Home Screen app metadata
  icons/                  App icons
  requirements.txt        Note: no Python dependencies
```

User plants, photos, and backups live in the **browser**, not in this folder. Do not commit `bochog-backup-*.json` exports unless you intend to share that garden.

## Cloud sync (architecture)

The app is local-first. Every plant uses a UUID, `createdAt`, and `updatedAt` so a later cloud layer can wrap `db.js` without rewriting screens.

| Option | Pros | Cons |
| --- | --- | --- |
| **A. GitHub** | Easy backups, simple setup | Not a database; not live sync |
| **B. Supabase (recommended)** | PostgreSQL, auth, API, realtime, free tier | Needs an account and table design |
| **C. Firebase** | Realtime sync, free tier | Stronger vendor lock-in |
| **D. SQLite + cloud backup** | Fast, offline first | You still have to write sync |

**Direction:** keep IndexedDB (browser-local, same role as SQLite on a phone) and add **Supabase** later for optional multi-device sync. The care catalog stays a static JSON file; only user plants, photos, logs, and settings would sync.

## Future roadmap

- Optional Supabase sign-in and realtime plant sync
- Push watering reminders
- Per-species care overrides on top of category guides
- Hosting on GitHub Pages, Cloudflare Pages, or a NAS (QNAP)

## Source note

Main UI files: `index.html`, `styles.css`, `app.js`, `db.js`.
Knowledge: `knowledge/catalog.json`.
