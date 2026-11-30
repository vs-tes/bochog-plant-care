import {
  addLog,
  copyPhoto,
  deletePlant,
  exportData,
  getConfig,
  getPhotoUrl,
  getPlant,
  importData,
  listLogs,
  listPlants,
  migrateLocalData,
  movePlant,
  nextSortOrder,
  saveConfig,
  savePhoto,
  savePlant,
} from "./db.js";
import {
  changePassword,
  clearSyncSession,
  isSyncEnabled,
  loadSyncConfig,
  login,
  normalizeStoredConfig,
  rememberDelete,
  runPlantSync,
} from "./cloud-sync.js";

document.documentElement.dataset.booted = "1";
normalizeStoredConfig();
import {
  ADD_CUSTOM_TYPE_VALUE,
  allTypeOptions,
  getCareProfile,
  loadCatalog,
  MISC_TYPE_ID,
  speciesNamesForType,
  typeLabel,
} from "./knowledge.js";
import { SCHEMA_VERSION } from "./migrate.js";
const LIGHT = {
  low: "Low light",
  medium: "Medium light",
  bright: "Bright indirect",
  direct: "Direct sun",
};

let LOCATIONS = [
  "Bathroom",
  "Bedroom",
  "Dining",
  "Genkan",
  "Kitchen",
  "LaundryRoom",
  "Living Room",
  "Stairs",
  "TatamiRoom",
  "Toilet 1F",
  "Toilet 2F",
];

let CUSTOM_TYPES = [];
let MIGRATION_REPORT = null;

const LOG_LABELS = {
  water: "Watered",
  fertilize: "Fertilized",
  repot: "Repotted",
};

const shell = document.getElementById("shell");
const toolbar = document.getElementById("toolbar");
const app = document.getElementById("app");
const photoUrls = new Map();
const homeState = {
  filter: "all",
  location: "all",
  plantType: "all",
  query: "",
  selectMode: false,
  selected: new Set(),
};
let syncMessage = "";

const settingsState = {
  locQuery: "",
  typeQuery: "",
};
let THEME = localStorage.getItem("bochog-theme") || "light";

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function addDays(iso, days) {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + Number(days));
  return d.toISOString().slice(0, 10);
}

function addMonths(iso, months) {
  const d = new Date(`${iso}T12:00:00`);
  d.setMonth(d.getMonth() + Number(months));
  return d.toISOString().slice(0, 10);
}

function parseHash() {
  const hash = location.hash.replace(/^#/, "") || "/";
  const parts = hash.split("/").filter(Boolean);
  if (parts.length === 0) return { name: "home" };
  if (parts[0] === "settings") return { name: "settings" };
  if (parts[0] === "new") return { name: "form", id: null };
  if (parts[0] === "edit" && parts[1]) return { name: "form", id: parts[1].split("?")[0] };
  if (parts[0] === "plant" && parts[1]) return { name: "detail", id: parts[1].split("?")[0] };
  return { name: "home" };
}

function go(path) {
  location.hash = path;
}

function daysUntil(iso) {
  const a = new Date(`${todayIso()}T12:00:00`);
  const b = new Date(`${iso}T12:00:00`);
  return Math.round((b - a) / 86400000);
}

function intervalStatus(last, every, { months = false, empty, overdue, now, soon, healthy }) {
  if (!every) return null;
  const next = last ? (months ? addMonths(last, every) : addDays(last, every)) : null;
  if (!next) return { key: "now", label: empty, next: null };
  const delta = daysUntil(next);
  if (delta < 0) return { key: "overdue", label: overdue(Math.abs(delta)), next };
  if (delta === 0) return { key: "now", label: now, next };
  if (delta <= 2) return { key: "soon", label: soon(delta), next };
  return { key: "healthy", label: healthy, next };
}

function waterStatus(plant) {
  return intervalStatus(plant.lastWatered, plant.waterEveryDays, {
    empty: "Set first water",
    overdue: (d) => `Overdue ${d}d`,
    now: "Water now",
    soon: (d) => `Due soon · ${d}d`,
    healthy: "Healthy",
  });
}

function fertilizeStatus(plant) {
  return intervalStatus(plant.lastFertilized, plant.fertilizeEveryDays, {
    empty: "Set first feed",
    overdue: (d) => `Feed overdue ${d}d`,
    now: "Fertilize now",
    soon: (d) => `Feed soon · ${d}d`,
    healthy: "Fed",
  });
}

function repotStatus(plant) {
  return intervalStatus(plant.lastRepotted, plant.repotEveryMonths, {
    months: true,
    empty: "Set first repot",
    overdue: (d) => `Repot overdue ${d}d`,
    now: "Repot now",
    soon: (d) => `Repot soon · ${d}d`,
    healthy: "Repotted",
  });
}

function prettyDate(iso) {
  if (!iso) return "—";
  return new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function canonicalLocation(value) {
  if (!value) return "";
  const compact = value.toLowerCase().replace(/\s+/g, "");
  return LOCATIONS.find((loc) => loc.toLowerCase().replace(/\s+/g, "") === compact) || value;
}

async function photoFor(id) {
  if (!id) return null;
  if (photoUrls.has(id)) return photoUrls.get(id);
  const url = await getPhotoUrl(id);
  if (url) photoUrls.set(id, url);
  return url;
}

function uid() {
  return crypto.randomUUID();
}

function plantTypes() {
  return allTypeOptions(CUSTOM_TYPES);
}

function slugifyType(name) {
  const base =
    String(name || "type")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "type";
  const taken = new Set(plantTypes().map((type) => type.id));
  let key = `custom-${base}`;
  let n = 2;
  while (taken.has(key)) {
    key = `custom-${base}-${n}`;
    n += 1;
  }
  return key;
}

async function persistCatalog() {
  await saveConfig({
    locations: LOCATIONS,
    customPlantTypes: CUSTOM_TYPES,
    theme: THEME,
    schemaVersion: SCHEMA_VERSION,
    migrationReport: MIGRATION_REPORT,
  });
}

function applyTheme(theme) {
  THEME = theme === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = THEME;
  localStorage.setItem("bochog-theme", THEME);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = THEME === "dark" ? "#121a16" : "#1f3d2c";
}

function applyConfig(config) {
  if (config?.locations?.length) LOCATIONS = config.locations;
  if (Array.isArray(config?.customPlantTypes)) CUSTOM_TYPES = config.customPlantTypes;
  if (config?.migrationReport) MIGRATION_REPORT = config.migrationReport;
  if (config?.theme) applyTheme(config.theme);
}

const COLLAPSE_KEY = "bochog-plant-collapsed";

function loadCollapsedGroups() {
  try {
    return JSON.parse(localStorage.getItem(COLLAPSE_KEY) || "{}") || {};
  } catch {
    return {};
  }
}

function isCollapsed(key) {
  return Boolean(loadCollapsedGroups()[key]);
}

function applyFoldState(key, collapsed) {
  const groups = loadCollapsedGroups();
  groups[key] = collapsed;
  localStorage.setItem(COLLAPSE_KEY, JSON.stringify(groups));
  const block = app.querySelector(`[data-collapse="${key}"]`);
  if (block) {
    block.classList.toggle("collapsed", collapsed);
    const head = block.querySelector(".fold-head");
    if (head) head.setAttribute("aria-expanded", collapsed ? "false" : "true");
  }
}

function setCollapsed(key, collapsed) {
  applyFoldState(key, collapsed);
}

function setCollapsedMany(keys, collapsed) {
  for (const key of keys) applyFoldState(key, collapsed);
}

function collapseControls(keys) {
  if (!keys.length) return "";
  return `<div class="fold-actions" role="group" aria-label="Option groups">
    <button type="button" class="chip" data-collapse-all="${keys.join(",")}">Collapse all</button>
    <button type="button" class="chip" data-expand-all="${keys.join(",")}">Expand all</button>
  </div>`;
}

function fold(key, title, body) {
  const collapsed = isCollapsed(key);
  return `<section class="fold ${collapsed ? "collapsed" : ""}" data-collapse="${key}">
    <button type="button" class="fold-head" data-toggle="${key}" aria-expanded="${collapsed ? "false" : "true"}">
      <span class="section-title">${escapeHtml(title)}</span>
      <span class="fold-chevron" aria-hidden="true">▾</span>
    </button>
    <div class="fold-body">${body}</div>
  </section>`;
}

function logoSvg() {
  return `<img class="logo" src="./icons/icon.svg" alt="" />`;
}

function locationSelect(selected) {
  const current = canonicalLocation(selected);
  const extra = current && !LOCATIONS.includes(current) ? current : null;
  return `
    <option value="">Unplaced</option>
    ${LOCATIONS.map((loc) => `<option value="${escapeAttr(loc)}" ${current === loc ? "selected" : ""}>${escapeHtml(loc)}</option>`).join("")}
    ${extra ? `<option value="${escapeAttr(extra)}" selected>${escapeHtml(extra)}</option>` : ""}
  `;
}

function plantTypeSelect(selected, { includeAdd = false } = {}) {
  const current = selected || "";
  const options = plantTypes();
  const extra = current && !options.some((type) => type.id === current);
  return `
    ${options
      .map(
        (type) =>
          `<option value="${escapeAttr(type.id)}" ${current === type.id ? "selected" : ""}>${escapeHtml(type.label)}</option>`
      )
      .join("")}
    ${extra ? `<option value="${escapeAttr(current)}" selected>${escapeHtml(current)}</option>` : ""}
    ${includeAdd ? `<option value="${ADD_CUSTOM_TYPE_VALUE}">+ Add Custom Plant Type</option>` : ""}
  `;
}

function decorate(plant) {
  return {
    ...plant,
    location: canonicalLocation(plant.location),
    typeLabel: typeLabel(plant.plantType, CUSTOM_TYPES),
    water: waterStatus(plant),
    fertilize: fertilizeStatus(plant),
    repot: repotStatus(plant),
  };
}

function groupPlants(plants) {
  const groups = new Map(LOCATIONS.map((loc) => [loc, []]));
  const extras = new Map();
  const unplaced = [];
  for (const plant of plants) {
    const loc = plant.location || "";
    if (!loc) unplaced.push(plant);
    else if (groups.has(loc)) groups.get(loc).push(plant);
    else {
      if (!extras.has(loc)) extras.set(loc, []);
      extras.get(loc).push(plant);
    }
  }
  const ordered = [];
  for (const loc of LOCATIONS) {
    if (groups.get(loc).length) ordered.push({ loc, plants: groups.get(loc) });
  }
  for (const [loc, list] of extras) ordered.push({ loc, plants: list });
  if (unplaced.length) ordered.push({ loc: "Unplaced", plants: unplaced });
  return ordered;
}

function backTarget(route) {
  if (route.name === "detail") return "#/";
  if (route.name === "settings") return "#/";
  if (route.name === "form") return route.id ? `#/plant/${route.id}` : "#/";
  return "#/";
}

function renderToolbar(route) {
  const isHome = route.name === "home";
  const isForm = route.name === "form";
  const isSettings = route.name === "settings";
  toolbar.innerHTML = `
    <nav class="app-toolbar-inner" aria-label="App">
      ${
        isHome
          ? ""
          : `<button class="icon-btn" type="button" data-go="${backTarget(route)}" aria-label="Back" title="Back">
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M15.4 7.4 14 6l-6 6 6 6 1.4-1.4L10.8 12z"/></svg>
      </button>`
      }
      <button class="toolbar-brand" type="button" data-go="#/" aria-label="Bochog Plant Care">
        ${logoSvg()}
        <span class="toolbar-brand-text">
          <span class="eyebrow">Plant Care</span>
          <span class="toolbar-title">Bochog</span>
        </span>
      </button>
      ${isForm || isSettings ? `<button class="primary compact" type="submit" form="${isForm ? "plantForm" : "settingsForm"}">Save</button>` : ""}
      <span class="toolbar-spacer"></span>
      <button class="icon-btn" type="button" data-go="#/settings" ${isSettings ? "disabled" : ""} aria-label="Settings" title="Settings">
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <path fill="currentColor" d="M19.14 12.94c.04-.31.06-.63.06-.94s-.02-.63-.06-.94l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.6-.22l-2.39.96a7.1 7.1 0 0 0-1.63-.94l-.36-2.54a.5.5 0 0 0-.5-.42h-3.84a.5.5 0 0 0-.5.42l-.36 2.54c-.59.24-1.13.56-1.63.94l-2.39-.96a.5.5 0 0 0-.6.22L2.77 8.84a.5.5 0 0 0 .12.64l2.03 1.58c-.04.31-.06.63-.06.94s.02.63.06.94L2.89 14.52a.5.5 0 0 0-.12.64l1.92 3.32c.14.24.43.34.69.22l2.39-.96c.5.38 1.04.7 1.63.94l.36 2.54c.05.24.26.42.5.42h3.84c.24 0 .45-.18.5-.42l.36-2.54c.59-.24 1.13-.56 1.63-.94l2.39.96c.26.12.55.02.69-.22l1.92-3.32a.5.5 0 0 0-.12-.64l-2.03-1.58ZM12 15.6A3.6 3.6 0 1 1 12 8.4a3.6 3.6 0 0 1 0 7.2Z"/>
        </svg>
      </button>
      <button class="primary compact" type="button" data-go="#/new" ${isForm && !route.id ? "disabled" : ""}>Add Plant</button>
    </nav>
  `;
}

function listBlock(items) {
  if (!items?.length) return "";
  return `<ul class="knowledge-list">${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`;
}

function renderKnowledge(profile) {
  if (!profile?.care) return "";
  const watering = profile.care.watering || {};
  const light = profile.care.light || {};
  const pet = profile.education?.petSafety || {};
  return `
    <section class="knowledge">
      <h2 class="section-title">Care guide</h2>
      <p class="hint">${escapeHtml(profile.label)}${profile.matchedSpecies ? ` · ${escapeHtml(profile.matchedSpecies.name)}` : ""}${profile.custom ? " · general houseplant guide" : ""}</p>
      <details class="knowledge-card" open>
        <summary>Watering by season</summary>
        <dl class="facts">
          <div><dt>Spring</dt><dd>${escapeHtml(watering.spring || "—")}</dd></div>
          <div><dt>Summer</dt><dd>${escapeHtml(watering.summer || "—")}</dd></div>
          <div><dt>Fall</dt><dd>${escapeHtml(watering.fall || "—")}</dd></div>
          <div><dt>Winter</dt><dd>${escapeHtml(watering.winter || "—")}</dd></div>
        </dl>
      </details>
      <details class="knowledge-card">
        <summary>Light, climate, and soil</summary>
        <dl class="facts">
          <div><dt>Low light</dt><dd>${escapeHtml(light.low || "—")}</dd></div>
          <div><dt>Medium light</dt><dd>${escapeHtml(light.medium || "—")}</dd></div>
          <div><dt>Bright indirect</dt><dd>${escapeHtml(light.bright || "—")}</dd></div>
          <div><dt>Direct sun</dt><dd>${escapeHtml(light.direct || "—")}</dd></div>
          <div><dt>Humidity</dt><dd>${escapeHtml(profile.care.humidity || "—")}</dd></div>
          <div><dt>Temperature</dt><dd>${escapeHtml(profile.care.temperature || "—")}</dd></div>
          <div><dt>Soil</dt><dd>${escapeHtml(profile.care.soil || "—")}</dd></div>
          <div><dt>Fertilizer</dt><dd>${escapeHtml(profile.care.fertilizer || "—")}</dd></div>
        </dl>
      </details>
      <details class="knowledge-card">
        <summary>Maintenance</summary>
        <dl class="facts">
          <div><dt>Repotting</dt><dd>${escapeHtml(profile.maintenance?.repotting || "—")}</dd></div>
          <div><dt>Pruning</dt><dd>${escapeHtml(profile.maintenance?.pruning || "—")}</dd></div>
          <div><dt>Propagation</dt><dd>${escapeHtml(profile.maintenance?.propagation || "—")}</dd></div>
          <div><dt>Growth rate</dt><dd>${escapeHtml(profile.maintenance?.growthRate || "—")}</dd></div>
          <div><dt>Mature size</dt><dd>${escapeHtml(profile.maintenance?.matureSize || "—")}</dd></div>
        </dl>
      </details>
      <details class="knowledge-card">
        <summary>Troubleshooting</summary>
        ${listBlock(profile.troubleshooting?.commonIssues)}
        <dl class="facts">
          <div><dt>Pest prevention</dt><dd>${escapeHtml(profile.troubleshooting?.pestPrevention || "—")}</dd></div>
          <div><dt>Disease prevention</dt><dd>${escapeHtml(profile.troubleshooting?.diseasePrevention || "—")}</dd></div>
          <div><dt>Overwatering</dt><dd>${escapeHtml(profile.troubleshooting?.overwatering || "—")}</dd></div>
          <div><dt>Underwatering</dt><dd>${escapeHtml(profile.troubleshooting?.underwatering || "—")}</dd></div>
        </dl>
      </details>
      <details class="knowledge-card">
        <summary>Tips, trivia, and pet safety</summary>
        <h3 class="knowledge-sub">Tips</h3>
        ${listBlock(profile.education?.tips)}
        <h3 class="knowledge-sub">Trivia</h3>
        ${listBlock(profile.education?.trivia)}
        <h3 class="knowledge-sub">Fun facts</h3>
        ${listBlock(profile.education?.funFacts)}
        <dl class="facts">
          <div><dt>Cats</dt><dd>${escapeHtml(pet.cats || "—")}</dd></div>
          <div><dt>Dogs</dt><dd>${escapeHtml(pet.dogs || "—")}</dd></div>
        </dl>
      </details>
    </section>
  `;
}

function syncPanel({ compact = false } = {}) {
  const cfg = loadSyncConfig();
  const signedIn = isSyncEnabled();
  const note =
    "This screen keeps its own copy. A home-screen icon does not share Safari’s login, so sign in on the icon itself. Use the Oracle address, not GitHub Pages.";
  if (signedIn) {
    const line =
      syncMessage ||
      (cfg.lastSyncAt ? `Last sync ${cfg.lastSyncAt.slice(0, 16).replace("T", " ")} UTC` : "Signed in");
    if (compact) {
      return `<p class="sync-line" data-sync-status>Signed in as ${escapeHtml(cfg.username || "household")}. ${escapeHtml(line)}</p>`;
    }
    return `<section class="sync-card">
      <h2>Household sync</h2>
      <p class="hint">Signed in as ${escapeHtml(cfg.username || "")}. ${escapeHtml(note)}</p>
      <p class="hint" data-sync-status>${escapeHtml(line)}</p>
      <div class="footer-links">
        <button class="primary" type="button" data-sync-now>Sync now</button>
        <button class="ghost" type="button" data-sync-out>Sign out</button>
      </div>
      <form data-sync-password-form>
        <h3 class="fold-subhead">Change password</h3>
        <label>Current password
          <input data-sync-current type="password" autocomplete="current-password" />
        </label>
        <label>New password
          <input data-sync-next type="password" autocomplete="new-password" />
        </label>
        <button class="ghost" type="submit">Save new password</button>
      </form>
    </section>`;
  }
  return `<form class="sync-card" data-sync-form>
    <h2>Sign in to load your plants</h2>
    <p class="hint">${escapeHtml(note)}</p>
    <label>Username
      <input data-sync-user name="username" autocomplete="username" value="${escapeAttr(cfg.username || "bochog")}" />
    </label>
    <label>Password
      <input data-sync-pass name="password" type="password" autocomplete="current-password" />
    </label>
    <p class="hint" data-sync-status>${escapeHtml(syncMessage)}</p>
    <button class="primary" type="submit">Sign in</button>
  </form>`;
}

async function refreshSynced() {
  applyConfig(await getConfig());
  await route();
}

let syncing = false;

async function finishSync() {
  if (syncing) return;
  syncing = true;
  syncMessage = "Loading your plants…";
  try {
    await route();
    await runPlantSync({
      onRecords: async () => {
        syncMessage = "Plants loaded.";
        await refreshSynced();
      },
    });
    syncMessage = "Synced.";
    await refreshSynced();
  } catch (err) {
    syncMessage = err.message || String(err);
    await route();
  } finally {
    syncing = false;
  }
}

async function signIn(form) {
  const username = form.querySelector("[data-sync-user]")?.value.trim() || "";
  const password = form.querySelector("[data-sync-pass]")?.value || "";
  if (!username || !password) {
    syncMessage = "Enter the household username and password.";
    await route();
    return;
  }
  const status = form.querySelector("[data-sync-status]");
  if (status) status.textContent = "Signing in…";
  try {
    await login(username, password);
  } catch (err) {
    syncMessage = err.message || String(err);
    await route();
    return;
  }
  await finishSync();
}

async function renderHome() {
  const { filter, location, plantType, query, selectMode, selected } = homeState;
  const q = query.trim().toLowerCase();
  const plants = (await listPlants()).map(decorate);
  const visible = plants.filter((p) => {
    if (filter === "now" && p.water.key !== "now" && p.water.key !== "overdue") return false;
    if (filter === "soon" && p.water.key !== "soon") return false;
    if (filter === "healthy" && p.water.key !== "healthy") return false;
    if (location !== "all" && p.location !== location) return false;
    if (plantType !== "all" && (p.plantType || "") !== plantType) return false;
    if (!q) return true;
    return [p.name, p.location, p.notes, p.typeLabel].join(" ").toLowerCase().includes(q);
  });
  const groups = groupPlants(visible);

  app.classList.toggle("has-batch", selectMode);
  app.innerHTML = `
    ${syncPanel({ compact: true })}
    <header class="top home-tools">
      <button class="ghost" id="selectToggle">${selectMode ? "Done" : "Select"}</button>
    </header>
    <div class="row">
      <label class="field">Location
        <select id="locationFilter">
          <option value="all" ${location === "all" ? "selected" : ""}>All rooms</option>
          ${LOCATIONS.map((loc) => `<option value="${escapeAttr(loc)}" ${location === loc ? "selected" : ""}>${escapeHtml(loc)}</option>`).join("")}
          <option value="" ${location === "" ? "selected" : ""}>Unplaced</option>
        </select>
      </label>
      <label class="field">Plant type
        <select id="typeFilter">
          <option value="all" ${plantType === "all" ? "selected" : ""}>All types</option>
          ${plantTypes()
            .map((type) => `<option value="${escapeAttr(type.id)}" ${plantType === type.id ? "selected" : ""}>${escapeHtml(type.label)}</option>`)
            .join("")}
        </select>
      </label>
    </div>
    <input class="search" id="search" type="search" placeholder="Search name, type, notes" value="${escapeAttr(query)}" />
    <div class="filters">
      ${["all", "now", "soon", "healthy"]
        .map(
          (key) =>
            `<button class="chip ${filter === key ? "active" : ""}" data-filter="${key}">${
              { all: "All", now: "Water now", soon: "Due soon", healthy: "Healthy" }[key]
            }</button>`
        )
        .join("")}
    </div>
    ${
      visible.length === 0
        ? `<section class="empty">
            <h2>${plants.length ? "No matching plants" : "No plants here yet"}</h2>
            <p>${plants.length ? "Try another search or filter." : isSyncEnabled() ? "Add a plant, take a photo, and Bochog will keep the watering dates for you." : "Sign in above to download the plants saved for this household."}</p>
            ${plants.length ? "" : `<button class="primary" data-go="#/new">Add your first plant</button>`}
          </section>`
        : groups
            .map(
              (group) => `
            <section class="room" data-room="${escapeAttr(group.loc)}">
              <h2 class="room-title">${escapeHtml(group.loc)} <span>${group.plants.length}</span></h2>
              <div class="list">${group.plants
                .map((p, i) => plantCard(p, selectMode, selected.has(p.id), i === 0, i === group.plants.length - 1))
                .join("")}</div>
            </section>`
            )
            .join("")
    }
    ${
      selectMode
        ? `<div class="batch-bar">
            <button class="primary" id="batchWater" ${selected.size ? "" : "disabled"}>Water ${selected.size || ""}</button>
            <button class="ghost" id="clearSelect">Clear</button>
          </div>`
        : ""
    }
  `;

  for (const p of visible) {
    const img = app.querySelector(`[data-thumb="${p.id}"]`);
    if (!img) continue;
    const url = await photoFor(p.id);
    if (url) {
      img.replaceWith(Object.assign(document.createElement("img"), { className: "thumb", src: url, alt: p.name }));
    }
  }
}

function plantCard(p, selectMode, isSelected, isFirst, isLast) {
  const extra = [
    p.fertilize?.key === "now" || p.fertilize?.key === "overdue" ? `<span class="badge soon">${p.fertilize.label}</span>` : "",
    p.repot?.key === "now" || p.repot?.key === "overdue" ? `<span class="badge soon">${p.repot.label}</span>` : "",
  ].join("");
  const wateredToday = p.lastWatered === todayIso();
  return `
    <article class="card ${selectMode ? "selecting" : ""}">
      ${selectMode ? `<input type="checkbox" data-select="${p.id}" ${isSelected ? "checked" : ""} />` : ""}
      <a class="card-main" href="#/plant/${p.id}">
        <div class="thumb placeholder" data-thumb="${p.id}">🌿</div>
        <div class="meta">
          <h3>${escapeHtml(p.name)}</h3>
          <p class="where">${escapeHtml(p.typeLabel)}${p.location ? ` · ${escapeHtml(p.location)}` : ""}</p>
          <p class="when">Next water ${p.water.next ? prettyDate(p.water.next) : "—"}</p>
          <div class="badges">
            <span class="badge ${p.water.key}">${p.water.label}</span>
            ${extra}
          </div>
        </div>
      </a>
      ${
        selectMode
          ? ""
          : `<div class="card-actions">
              <div class="order-btns">
                <button type="button" class="icon-btn small" data-move="up" data-move-id="${p.id}" ${isFirst ? "disabled" : ""} aria-label="Move up" title="Move up">↑</button>
                <button type="button" class="icon-btn small" data-move="down" data-move-id="${p.id}" ${isLast ? "disabled" : ""} aria-label="Move down" title="Move down">↓</button>
              </div>
              <button type="button" class="${wateredToday ? "ghost" : "primary"} water-btn" data-quick-water="${p.id}">${
                wateredToday ? "Watered" : "Water"
              }</button>
            </div>`
      }
    </article>
  `;
}

async function markCare(plant, type) {
  const date = todayIso();
  if (type === "water") plant.lastWatered = date;
  if (type === "fertilize") plant.lastFertilized = date;
  if (type === "repot") plant.lastRepotted = date;
  await savePlant(plant);
  await addLog({ plantId: plant.id, type, date });
}

function nextCloneName(name, existingNames) {
  const taken = new Set(existingNames.map((n) => n.toLowerCase()));
  const match = String(name || "Plant")
    .trim()
    .match(/^(.*?)(?:\s+(\d+))?$/);
  const stem = (match?.[1] || name || "Plant").trim();
  let n = match?.[2] ? Number(match[2]) + 1 : 2;
  let candidate = `${stem} ${n}`;
  while (taken.has(candidate.toLowerCase())) {
    n += 1;
    candidate = `${stem} ${n}`;
  }
  return candidate;
}

async function clonePlant(id) {
  const plant = await getPlant(id);
  if (!plant) return;
  const plants = await listPlants();
  const newId = uid();
  const clone = {
    ...plant,
    id: newId,
    name: nextCloneName(
      plant.name,
      plants.map((p) => p.name)
    ),
    sortOrder: (Number(plant.sortOrder) || 0) + 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  delete clone.mistEveryDays;
  delete clone.lastMisted;
  await savePlant(clone);
  await copyPhoto(id, newId);
  sessionStorage.setItem("bochogJustCloned", newId);
  go(`#/edit/${newId}`);
}

function formActions(extra = "") {
  return `
    <div class="form-actions">
      <button class="primary" type="submit" form="plantForm">Save plant</button>
      ${extra}
    </div>
  `;
}

async function addCustomType(label) {
  const name = String(label || "").trim();
  if (!name) return null;
  const existing = plantTypes().find((type) => type.label.toLowerCase() === name.toLowerCase());
  if (existing) return existing.id;
  const id = slugifyType(name);
  CUSTOM_TYPES.push({ id, label: name });
  await persistCatalog();
  return id;
}

async function renderSettings() {
  const locQ = settingsState.locQuery.trim().toLowerCase();
  const typeQ = settingsState.typeQuery.trim().toLowerCase();
  const locItems = LOCATIONS.map((loc, i) => ({ loc, i })).filter(({ loc }) => !locQ || loc.toLowerCase().includes(locQ));
  const typeItems = plantTypes().filter((type) => !typeQ || type.label.toLowerCase().includes(typeQ));
  const report = MIGRATION_REPORT;
  const settingKeys = [
    "settings:theme",
    "settings:backup",
    ...(report ? ["settings:migration"] : []),
    "settings:locations",
    "settings:types",
  ];

  app.innerHTML = `
    <h1 class="page-title">Settings</h1>
    ${syncPanel({ compact: false })}
    ${collapseControls(settingKeys)}
    <form id="settingsForm" class="form">
      ${fold(
        "settings:theme",
        "Theme",
        `<p class="hint">Choose a light or dark look for Bochog on this device.</p>
      <div class="theme-row">
        <button type="button" class="chip ${THEME === "light" ? "active" : ""}" data-theme-pick="light">Light</button>
        <button type="button" class="chip ${THEME === "dark" ? "active" : ""}" data-theme-pick="dark">Dark</button>
      </div>`
      )}
      ${fold(
        "settings:backup",
        "Backup",
        `<p class="hint">Export includes photos, rooms, plant types, names, care logs, and schedules. To use another device, Export here, share the file (AirDrop / iCloud Drive), then Import there. Import replaces data on that device.</p>
      <div class="footer-links">
        <button class="ghost" type="button" id="exportBtn">Export backup</button>
        <label class="ghost file-btn">Import backup<input id="importFile" type="file" accept="application/json" /></label>
      </div>`
      )}
      ${
        report
          ? fold(
              "settings:migration",
              "Last migration",
              `<p class="hint">${escapeHtml(prettyDate(report.migratedAt?.slice(0, 10)))}: ${report.plantCount} plants kept. ${report.mistFieldsRemoved ? "Misting schedules were removed. " : ""}${report.uncertain.length + report.unmatched.length} needed a closer look.</p>
             ${
               report.uncertain.length || report.unmatched.length
                 ? `<ul class="log">${[...report.uncertain, ...report.unmatched]
                     .map(
                       (row) =>
                         `<li><strong>${escapeHtml(row.mappedName)}</strong> ${escapeHtml(row.reason)}</li>`
                     )
                     .join("")}</ul>`
                 : `<p class="notes">Every plant mapped to a standard category.</p>`
             }`
            )
          : ""
      }
      ${fold(
        "settings:locations",
        "Locations",
        `<p class="hint">Rooms used in the Location dropdown.</p>
      <input class="search" id="locSearch" type="search" placeholder="Search rooms" value="${escapeAttr(settingsState.locQuery)}" />
      <label class="field">Jump to a room
        <select id="locJump">
          <option value="">All rooms</option>
          ${LOCATIONS.map((loc) => `<option value="${escapeAttr(loc)}" ${settingsState.locQuery === loc ? "selected" : ""}>${escapeHtml(loc)}</option>`).join("")}
        </select>
      </label>
      <ul class="edit-list">
        ${
          locItems.length
            ? locItems
                .map(
                  ({ loc, i }) => `
          <li>
            <input data-loc-index="${i}" value="${escapeAttr(loc)}" />
            <button type="button" class="danger compact" data-del-loc="${i}">Delete</button>
          </li>`
                )
                .join("")
            : `<li class="hint">No rooms match.</li>`
        }
      </ul>
      <div class="add-row">
        <input id="newLocation" placeholder="New room" />
        <button type="button" class="primary" id="addLocation">Add</button>
      </div>`
      )}
      ${fold(
        "settings:types",
        "Plant types",
        `<p class="hint">Built-in categories cannot be deleted. Add your own types for groups that are not in the list.</p>
      <input class="search" id="typeSearch" type="search" placeholder="Search plant types" value="${escapeAttr(settingsState.typeQuery)}" />
      <div class="type-list">
        ${typeItems
          .map((type) =>
            type.custom
              ? `<article class="type-card">
                  <label>Custom type<input data-custom-label="${escapeAttr(type.id)}" value="${escapeAttr(type.label)}" /></label>
                  <button type="button" class="danger compact" data-del-custom="${escapeAttr(type.id)}">Delete</button>
                </article>`
              : `<article class="type-card built-in"><strong>${escapeHtml(type.label)}</strong><span class="hint">Built-in</span></article>`
          )
          .join("")}
      </div>
      <div class="add-row">
        <input id="newCustomType" placeholder="New plant type" />
        <button type="button" class="primary" id="addCustomType">+ Add Custom Plant Type</button>
      </div>`
      )}
      <div class="form-actions">
        <button class="primary" type="submit">Save settings</button>
      </div>
    </form>
  `;
}

async function renderDetail(id) {
  const plant = await getPlant(id);
  if (!plant) {
    go("#/");
    return;
  }
  const decorated = decorate(plant);
  const photo = await photoFor(plant.id);
  const logs = await listLogs(plant.id);
  const profile = getCareProfile(plant.plantType || MISC_TYPE_ID, plant.name, CUSTOM_TYPES);
  app.innerHTML = `
    <div class="detail-hero">
      ${photo ? `<img src="${photo}" alt="${escapeHtml(plant.name)}" />` : `<div class="hero-fallback">🌿</div>`}
    </div>
    <header class="top">
      <div>
        <p class="eyebrow">${escapeHtml(decorated.typeLabel)} · ${escapeHtml(decorated.location || "Unplaced")}</p>
        <h1>${escapeHtml(plant.name)}</h1>
      </div>
      <div class="header-actions">
        <button class="ghost" type="button" data-clone="${plant.id}">Clone</button>
        <button class="ghost" type="button" data-go="#/edit/${plant.id}">Edit</button>
      </div>
    </header>
    <div class="badges">
      <span class="badge ${decorated.water.key}">${decorated.water.label}</span>
      ${decorated.fertilize ? `<span class="badge ${decorated.fertilize.key}">${decorated.fertilize.label}</span>` : ""}
      ${decorated.repot ? `<span class="badge ${decorated.repot.key}">${decorated.repot.label}</span>` : ""}
    </div>
    <div class="actions">
      <button class="primary" data-care="water">Mark watered</button>
      <button class="primary" data-care="fertilize" ${plant.fertilizeEveryDays ? "" : "disabled"}>Mark fertilized</button>
      <button class="primary" data-care="repot" ${plant.repotEveryMonths ? "" : "disabled"}>Mark repotted</button>
    </div>
    <div class="stat-grid">
      <div class="stat"><span>Water every</span><strong>${plant.waterEveryDays} days</strong></div>
      <div class="stat"><span>Last watered</span><strong>${prettyDate(plant.lastWatered)}</strong></div>
      <div class="stat"><span>Next water</span><strong>${prettyDate(decorated.water.next)}</strong></div>
      <div class="stat"><span>Light</span><strong>${LIGHT[plant.light] || "—"}</strong></div>
      <div class="stat"><span>Fertilize every</span><strong>${plant.fertilizeEveryDays ? `${plant.fertilizeEveryDays} days` : "Off"}</strong></div>
      <div class="stat"><span>Last fertilized</span><strong>${prettyDate(plant.lastFertilized)}</strong></div>
      <div class="stat"><span>Repot every</span><strong>${plant.repotEveryMonths ? `${plant.repotEveryMonths} months` : "Off"}</strong></div>
      <div class="stat"><span>Last repotted</span><strong>${prettyDate(plant.lastRepotted)}</strong></div>
    </div>
    ${plant.notes ? `<h2 class="section-title">Notes</h2><p class="notes">${escapeHtml(plant.notes)}</p>` : ""}
    ${renderKnowledge(profile)}
    <h2 class="section-title">Care log</h2>
    ${
      logs.length
        ? `<ol class="log">${logs
            .slice(0, 30)
            .map((row) => `<li><strong>${LOG_LABELS[row.type] || row.type}</strong> ${prettyDate(row.date)}</li>`)
            .join("")}</ol>`
        : `<p class="hint">No history yet. Mark watered, fertilized, or repotted to start the log.</p>`
    }
  `;
}

function formValues(plant) {
  return {
    name: plant?.name || "",
    plantType: plant?.plantType || MISC_TYPE_ID,
    location: canonicalLocation(plant?.location || ""),
    light: plant?.light || "bright",
    waterEveryDays: plant?.waterEveryDays ?? 7,
    lastWatered: plant?.lastWatered || "",
    fertilizeEveryDays: plant?.fertilizeEveryDays ?? "",
    lastFertilized: plant?.lastFertilized || "",
    repotEveryMonths: plant?.repotEveryMonths ?? "",
    lastRepotted: plant?.lastRepotted || "",
    notes: plant?.notes || "",
  };
}

function applyTypeDefaults(form, typeId) {
  const profile = getCareProfile(typeId, form.name.value, CUSTOM_TYPES);
  if (!profile?.defaults) return;
  form.light.value = profile.defaults.light || form.light.value;
  form.waterEveryDays.value = profile.defaults.waterEveryDays ?? form.waterEveryDays.value;
  form.fertilizeEveryDays.value = profile.defaults.fertilizeEveryDays || "";
  form.repotEveryMonths.value = profile.defaults.repotEveryMonths || "";
  updateSpeciesHints(typeId);
}

function updateSpeciesHints(typeId) {
  const list = app.querySelector("#speciesHints");
  if (!list) return;
  list.innerHTML = speciesNamesForType(typeId)
    .map((name) => `<option value="${escapeAttr(name)}"></option>`)
    .join("");
}

function readPlantForm(form, plant) {
  const data = new FormData(form);
  const name = String(data.get("name") || "").trim();
  const waterEveryDays = Number(data.get("waterEveryDays"));
  if (!name) throw new Error("Please enter a plant name.");
  if (!Number.isFinite(waterEveryDays) || waterEveryDays < 1) {
    throw new Error("Watering interval must be at least 1 day.");
  }
  const fertilizeEveryDays = Number(data.get("fertilizeEveryDays")) || 0;
  const repotEveryMonths = Number(data.get("repotEveryMonths")) || 0;
  if (fertilizeEveryDays < 0 || repotEveryMonths < 0) {
    throw new Error("Care intervals cannot be negative.");
  }
  return {
    id: plant?.id || uid(),
    name,
    plantType: String(data.get("plantType") || MISC_TYPE_ID).trim() || MISC_TYPE_ID,
    location: canonicalLocation(String(data.get("location") || "").trim()),
    light: String(data.get("light")),
    waterEveryDays,
    lastWatered: String(data.get("lastWatered")) || null,
    fertilizeEveryDays,
    lastFertilized: String(data.get("lastFertilized")) || null,
    repotEveryMonths,
    lastRepotted: String(data.get("lastRepotted")) || null,
    notes: String(data.get("notes")).trim(),
    sortOrder: plant?.sortOrder,
    createdAt: plant?.createdAt || new Date().toISOString(),
  };
}

function showFormError(message) {
  let el = app.querySelector(".form-error");
  if (!el) {
    el = document.createElement("p");
    el.className = "form-error";
    const form = app.querySelector("#plantForm") || app.querySelector("#settingsForm");
    form?.prepend(el);
  }
  el.textContent = message;
  el.hidden = !message;
}

async function renderForm(id) {
  const plant = id ? await getPlant(id) : null;
  const v = formValues(plant);
  const photo = plant ? await photoFor(plant.id) : null;
  const justCloned = plant && sessionStorage.getItem("bochogJustCloned") === plant.id;
  if (justCloned) sessionStorage.removeItem("bochogJustCloned");
  const extra = plant
    ? `<button class="ghost" type="button" id="cloneBtn">Clone as new plant</button>
       <button class="danger" type="button" id="deleteBtn">Delete plant</button>`
    : "";
  app.innerHTML = `
    <h1 class="page-title">${justCloned ? "Cloned plant" : plant ? "Edit plant" : "New plant"}</h1>
    ${justCloned ? `<p class="hint">Same photo, room, and watering schedule. Rename it or change the type, then save.</p>` : ""}
    <p class="form-error" hidden></p>
    <form class="form" id="plantForm">
      <label>Plant type
        <select id="preset" name="plantType">
          ${plantTypeSelect(v.plantType, { includeAdd: true })}
        </select>
      </label>
      <label>Plant name
        <input name="name" required value="${escapeAttr(v.name)}" placeholder="Prince of Orange" list="speciesHints" />
      </label>
      <datalist id="speciesHints"></datalist>
      <div class="row">
        <label>Location
          <select name="location">${locationSelect(v.location)}</select>
        </label>
        <label>Light
          <select name="light">
            ${Object.entries(LIGHT)
              .map(([key, label]) => `<option value="${key}" ${v.light === key ? "selected" : ""}>${label}</option>`)
              .join("")}
          </select>
        </label>
      </div>
      <div class="photo-picker">
        <div id="photoPreview">${photo ? `<img src="${photo}" alt="" />` : ""}</div>
        <label class="primary file-btn" style="text-align:center">
          ${photo ? "Change photo" : "Add photo"}
          <input id="photoInput" type="file" accept="image/*" />
        </label>
      </div>
      <div class="row">
        <label>Water every (days)<input name="waterEveryDays" type="number" min="1" required value="${v.waterEveryDays}" /></label>
        <label>Last watered<input name="lastWatered" type="date" value="${v.lastWatered}" /></label>
      </div>
      <div class="row">
        <label>Fertilize every (days)<input name="fertilizeEveryDays" type="number" min="0" placeholder="Off" value="${v.fertilizeEveryDays}" /></label>
        <label>Last fertilized<input name="lastFertilized" type="date" value="${v.lastFertilized}" /></label>
      </div>
      <div class="row">
        <label>Repot every (months)<input name="repotEveryMonths" type="number" min="0" placeholder="Off" value="${v.repotEveryMonths}" /></label>
        <label>Last repotted<input name="lastRepotted" type="date" value="${v.lastRepotted}" /></label>
      </div>
      <label>Notes<textarea name="notes" placeholder="Likes to dry out a little…">${escapeHtml(v.notes)}</textarea></label>
      ${formActions(extra)}
    </form>
  `;
  updateSpeciesHints(v.plantType);

  let photoBlob = null;
  app.querySelector("#photoInput").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      photoBlob = await compressImage(file);
      const url = URL.createObjectURL(photoBlob);
      app.querySelector("#photoPreview").innerHTML = `<img src="${url}" alt="" />`;
    } catch (error) {
      showFormError("Could not read that photo. Try another image.");
      console.error(error);
    }
  });

  app.querySelector("#preset")?.addEventListener("change", async (e) => {
    const form = app.querySelector("#plantForm");
    if (e.target.value === ADD_CUSTOM_TYPE_VALUE) {
      const label = prompt("New plant type name");
      const id = label ? await addCustomType(label) : null;
      if (!id) {
        e.target.value = v.plantType || MISC_TYPE_ID;
        return;
      }
      const option = document.createElement("option");
      option.value = id;
      option.textContent = label.trim();
      e.target.insertBefore(option, e.target.lastElementChild);
      e.target.value = id;
    }
    applyTypeDefaults(form, e.target.value);
  });

  app.querySelector("#plantForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const next = readPlantForm(e.target, plant);
      if (next.sortOrder == null) next.sortOrder = await nextSortOrder();
      await savePlant(next);
      if (photoBlob) await savePhoto(next.id, photoBlob);
      photoUrls.delete(next.id);
      go(`#/plant/${next.id}`);
    } catch (error) {
      showFormError(error.message || "Could not save this plant.");
      console.error(error);
    }
  });

  app.querySelector("#cloneBtn")?.addEventListener("click", () => clonePlant(plant.id));

  app.querySelector("#deleteBtn")?.addEventListener("click", async () => {
    if (!confirm(`Delete ${plant.name}?`)) return;
    rememberDelete("plants", plant.id);
    await deletePlant(plant.id);
    photoUrls.delete(plant.id);
    go("#/");
  });
}

function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function escapeAttr(value) {
  return escapeHtml(value).replaceAll('"', "&quot;");
}

function compressImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const max = 1200;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(
        (blob) => {
          URL.revokeObjectURL(url);
          resolve(blob || file);
        },
        "image/jpeg",
        0.82
      );
    };
    img.onerror = reject;
    img.src = url;
  });
}

async function route() {
  const r = parseHash();
  renderToolbar(r);
  app.classList.remove("has-batch");
  if (r.name === "settings") return renderSettings();
  if (r.name === "detail") return renderDetail(r.id);
  if (r.name === "form") return renderForm(r.id);
  return renderHome();
}

shell.addEventListener("click", (e) => {
  const themePick = e.target.closest("[data-theme-pick]")?.dataset.themePick;
  if (themePick) {
    e.preventDefault();
    applyTheme(themePick);
    persistCatalog();
    renderSettings();
    return;
  }
  const goTo = e.target.closest("[data-go]")?.dataset.go;
  if (goTo) {
    e.preventDefault();
    go(goTo);
  }
  const filter = e.target.closest("[data-filter]")?.dataset.filter;
  if (filter) {
    e.preventDefault();
    homeState.filter = filter;
    renderHome();
  }
  const cloneId = e.target.closest("[data-clone]")?.dataset.clone;
  if (cloneId) {
    e.preventDefault();
    clonePlant(cloneId);
  }
});

shell.addEventListener("click", async (e) => {
  if (e.target.closest("[data-sync-now]")) {
    e.preventDefault();
    await finishSync();
    return;
  }
  if (e.target.closest("[data-sync-out]")) {
    e.preventDefault();
    clearSyncSession();
    syncMessage = "Signed out on this device.";
    await route();
    return;
  }
  const toggle = e.target.closest("[data-toggle]")?.dataset.toggle;
  if (toggle) {
    e.preventDefault();
    setCollapsed(toggle, !isCollapsed(toggle));
    return;
  }
  const collapseAll = e.target.closest("[data-collapse-all]")?.dataset.collapseAll;
  if (collapseAll) {
    e.preventDefault();
    setCollapsedMany(collapseAll.split(",").filter(Boolean), true);
    return;
  }
  const expandAll = e.target.closest("[data-expand-all]")?.dataset.expandAll;
  if (expandAll) {
    e.preventDefault();
    setCollapsedMany(expandAll.split(",").filter(Boolean), false);
    return;
  }
  if (e.target.id === "selectToggle") {
    homeState.selectMode = !homeState.selectMode;
    if (!homeState.selectMode) homeState.selected.clear();
    renderHome();
    return;
  }
  const moveBtn = e.target.closest("[data-move]");
  if (moveBtn) {
    e.preventDefault();
    const room = moveBtn.closest("[data-room]");
    const peerIds = room ? [...room.querySelectorAll('[data-move="up"]')].map((btn) => btn.dataset.moveId) : null;
    await movePlant(moveBtn.dataset.moveId, moveBtn.dataset.move, peerIds);
    await renderHome();
    return;
  }
  const quickWater = e.target.closest("[data-quick-water]")?.dataset.quickWater;
  if (quickWater) {
    e.preventDefault();
    const plant = await getPlant(quickWater);
    if (plant) {
      await markCare(plant, "water");
      await renderHome();
    }
    return;
  }
  if (e.target.id === "clearSelect") {
    homeState.selected.clear();
    renderHome();
    return;
  }
  if (e.target.id === "batchWater") {
    const ids = [...homeState.selected];
    for (const id of ids) {
      const plant = await getPlant(id);
      if (plant) await markCare(plant, "water");
    }
    homeState.selected.clear();
    homeState.selectMode = false;
    renderHome();
    return;
  }
  const care = e.target.closest("[data-care]")?.dataset.care;
  if (care) {
    const id = parseHash().id;
    const plant = await getPlant(id);
    if (!plant) return;
    await markCare(plant, care);
    renderDetail(id);
    return;
  }
  if (e.target.id === "addLocation") {
    const input = app.querySelector("#newLocation");
    const name = input?.value.trim();
    if (!name) return;
    if (LOCATIONS.some((loc) => loc.toLowerCase() === name.toLowerCase())) return;
    LOCATIONS.push(name);
    await persistCatalog();
    renderSettings();
    return;
  }
  if (e.target.id === "addCustomType") {
    const name = app.querySelector("#newCustomType")?.value.trim();
    if (!name) return;
    await addCustomType(name);
    renderSettings();
    return;
  }
  const delLoc = e.target.closest("[data-del-loc]")?.dataset.delLoc;
  if (delLoc !== undefined) {
    const index = Number(delLoc);
    const removed = LOCATIONS[index];
    if (!confirm(`Delete location “${removed}”? Plants keep their current room until you edit them.`)) return;
    LOCATIONS.splice(index, 1);
    if (homeState.location === removed) homeState.location = "all";
    await persistCatalog();
    renderSettings();
    return;
  }
  const delCustom = e.target.closest("[data-del-custom]")?.dataset.delCustom;
  if (delCustom) {
    const label = CUSTOM_TYPES.find((type) => type.id === delCustom)?.label || delCustom;
    if (!confirm(`Delete “${label}”? Plants of this type will keep the name until you edit them.`)) return;
    CUSTOM_TYPES = CUSTOM_TYPES.filter((type) => type.id !== delCustom);
    if (homeState.plantType === delCustom) homeState.plantType = "all";
    await persistCatalog();
    renderSettings();
    return;
  }
  if (e.target.id === "exportBtn") {
    const data = await exportData();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `bochog-backup-${todayIso()}.json`;
    a.click();
  }
});

shell.addEventListener("submit", async (e) => {
  if (e.target.matches("[data-sync-form]")) {
    e.preventDefault();
    await signIn(e.target);
    return;
  }
  if (e.target.matches("[data-sync-password-form]")) {
    e.preventDefault();
    const currentPassword = e.target.querySelector("[data-sync-current]")?.value || "";
    const newPassword = e.target.querySelector("[data-sync-next]")?.value || "";
    try {
      await changePassword(currentPassword, newPassword);
      syncMessage = "Password updated. Sign in again on your other devices.";
    } catch (err) {
      syncMessage = err.message || String(err);
    }
    await route();
    return;
  }
  if (e.target.id !== "settingsForm") return;
  e.preventDefault();
  await persistCatalog();
  const btn = e.target.querySelector('button[type="submit"]');
  if (btn) {
    const prev = btn.textContent;
    btn.textContent = "Saved";
    setTimeout(() => {
      btn.textContent = prev;
    }, 1200);
  }
});

shell.addEventListener("change", async (e) => {
  if (e.target.dataset.locIndex !== undefined) {
    const index = Number(e.target.dataset.locIndex);
    const next = e.target.value.trim();
    const prev = LOCATIONS[index];
    if (!next || next === prev) {
      e.target.value = prev;
      return;
    }
    const plants = await listPlants();
    for (const plant of plants) {
      if (plant.location === prev) {
        plant.location = next;
        await savePlant(plant);
      }
    }
    LOCATIONS[index] = next;
    if (homeState.location === prev) homeState.location = next;
    await persistCatalog();
    return;
  }
  if (e.target.dataset.customLabel) {
    const id = e.target.dataset.customLabel;
    const next = e.target.value.trim();
    const type = CUSTOM_TYPES.find((item) => item.id === id);
    if (!next || !type) {
      e.target.value = type?.label || "";
      return;
    }
    type.label = next;
    await persistCatalog();
    return;
  }
  if (e.target.id === "locJump") {
    settingsState.locQuery = e.target.value;
    renderSettings();
    return;
  }
  if (e.target.id === "locationFilter") {
    homeState.location = e.target.value;
    renderHome();
    return;
  }
  if (e.target.id === "typeFilter") {
    homeState.plantType = e.target.value;
    renderHome();
    return;
  }
  if (e.target.dataset.select) {
    if (e.target.checked) homeState.selected.add(e.target.dataset.select);
    else homeState.selected.delete(e.target.dataset.select);
    renderHome();
    return;
  }
  if (e.target.id !== "importFile") return;
  const file = e.target.files?.[0];
  if (!file) return;
  if (!confirm("Import will replace plants on this device. Continue?")) return;
  try {
    const payload = JSON.parse(await file.text());
    const report = await importData(payload);
    if (report) MIGRATION_REPORT = report;
    applyConfig(payload.config || (await getConfig()));
    applyConfig(await getConfig());
    photoUrls.clear();
    go("#/");
    route();
  } catch (error) {
    alert("Could not import that backup. Check that it is a Bochog JSON export.");
    console.error(error);
  }
});

shell.addEventListener("input", (e) => {
  const start = e.target.selectionStart;
  if (e.target.id === "search") {
    homeState.query = e.target.value;
    renderHome().then(() => restoreCaret("search", start));
    return;
  }
  if (e.target.id === "locSearch") {
    settingsState.locQuery = e.target.value;
    renderSettings().then(() => restoreCaret("locSearch", start));
    return;
  }
  if (e.target.id === "typeSearch") {
    settingsState.typeQuery = e.target.value;
    renderSettings().then(() => restoreCaret("typeSearch", start));
  }
});

function restoreCaret(id, start) {
  const el = app.querySelector(`#${id}`);
  if (!el) return;
  el.focus();
  if (typeof start === "number") el.setSelectionRange(start, start);
}

window.addEventListener("hashchange", route);

async function boot() {
  applyTheme(localStorage.getItem("bochog-theme") || "light");
  renderToolbar(parseHash());
  try {
    await loadCatalog();
    const existing = await listPlants();
    if (existing.length) {
      const report = await migrateLocalData();
      if (report) MIGRATION_REPORT = report;
    }
    applyConfig(await getConfig());
    await route();
  } catch (error) {
    console.error("Could not load settings", error);
    app.innerHTML = `<section class="empty"><h2>Could not open the plant database</h2><p>Reload the page. If this is the home-screen icon, sign in on this screen after it opens.</p></section>`;
    return;
  }
  if (isSyncEnabled()) finishSync().catch((err) => console.warn("cloud sync skipped", err));
}

boot();

if ("serviceWorker" in navigator) {
  let refreshing = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (refreshing) return;
    refreshing = true;
    location.reload();
  });
  navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" });
}
