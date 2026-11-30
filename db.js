/**
 * Local user data (IndexedDB).
 * Records use UUIDs and updatedAt so a future Supabase sync layer can wrap these
 * functions without changing the rest of the app.
 */
import { migratePayload, needsMigration, SCHEMA_VERSION } from "./migrate.js";
import { loadCatalog } from "./knowledge.js";

const DB_NAME = "bochog-plant-care";
const DB_VERSION = 4;

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("plants")) {
        db.createObjectStore("plants", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("photos")) {
        db.createObjectStore("photos", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("logs")) {
        const logs = db.createObjectStore("logs", { keyPath: "id" });
        logs.createIndex("plantId", "plantId", { unique: false });
      }
      if (!db.objectStoreNames.contains("settings")) {
        db.createObjectStore("settings", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("backups")) {
        db.createObjectStore("backups", { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Database transaction aborted"));
  });
}

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function listPlants() {
  const db = await openDb();
  const tx = db.transaction("plants", "readonly");
  const rows = (await requestToPromise(tx.objectStore("plants").getAll())) || [];
  await txDone(tx);
  rows.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || (a.name || "").localeCompare(b.name || ""));
  return rows;
}

export async function getPlant(id) {
  const db = await openDb();
  const tx = db.transaction("plants", "readonly");
  const row = (await requestToPromise(tx.objectStore("plants").get(id))) || null;
  await txDone(tx);
  return row;
}

export async function savePlant(plant, { preserveUpdatedAt = false } = {}) {
  const row = {
    ...plant,
    updatedAt: preserveUpdatedAt && plant.updatedAt ? plant.updatedAt : new Date().toISOString(),
  };
  delete row.mistEveryDays;
  delete row.lastMisted;
  const db = await openDb();
  const tx = db.transaction("plants", "readwrite");
  tx.objectStore("plants").put(row);
  await txDone(tx);
  return row;
}

export async function savePlants(plants) {
  const db = await openDb();
  const tx = db.transaction("plants", "readwrite");
  const stamp = new Date().toISOString();
  for (const plant of plants) {
    const row = { ...plant, updatedAt: stamp };
    delete row.mistEveryDays;
    delete row.lastMisted;
    tx.objectStore("plants").put(row);
  }
  await txDone(tx);
}

export async function deletePlant(id) {
  const db = await openDb();
  const tx = db.transaction(["plants", "photos", "logs"], "readwrite");
  tx.objectStore("plants").delete(id);
  tx.objectStore("photos").delete(id);
  const index = tx.objectStore("logs").index("plantId");
  const range = IDBKeyRange.only(id);
  index.openCursor(range).onsuccess = (event) => {
    const cursor = event.target.result;
    if (cursor) {
      cursor.delete();
      cursor.continue();
    }
  };
  await txDone(tx);
}

export async function savePhoto(id, blob, updatedAt, { dirty = true } = {}) {
  const db = await openDb();
  const tx = db.transaction("photos", "readwrite");
  tx.objectStore("photos").put({
    id,
    blob,
    dirty: Boolean(dirty),
    updatedAt: updatedAt || new Date().toISOString(),
  });
  await txDone(tx);
}

export async function readPhotoBlob(id) {
  const db = await openDb();
  const tx = db.transaction("photos", "readonly");
  const row = await requestToPromise(tx.objectStore("photos").get(id));
  await txDone(tx);
  return row?.blob || null;
}

export async function listPhotoStamps() {
  const db = await openDb();
  const tx = db.transaction("photos", "readonly");
  const rows = (await requestToPromise(tx.objectStore("photos").getAll())) || [];
  await txDone(tx);
  return rows
    .filter((row) => row?.blob)
    .map((row) => ({ id: row.id, updatedAt: row.updatedAt || "", dirty: Boolean(row.dirty) }));
}

export async function listDirtyPhotos() {
  const rows = await listPhotoStamps();
  return rows.filter((row) => row.dirty);
}

export async function markPhotoClean(id, updatedAt) {
  const db = await openDb();
  const tx = db.transaction("photos", "readwrite");
  const store = tx.objectStore("photos");
  const row = await requestToPromise(store.get(id));
  if (row) {
    store.put({ ...row, dirty: false, updatedAt: updatedAt || row.updatedAt || new Date().toISOString() });
  }
  await txDone(tx);
}

export async function copyPhoto(fromId, toId) {
  if (!fromId || fromId === toId) return;
  const db = await openDb();
  const tx = db.transaction("photos", "readwrite");
  const store = tx.objectStore("photos");
  const row = await requestToPromise(store.get(fromId));
  if (row?.blob) {
    store.put({ id: toId, blob: row.blob, dirty: true, updatedAt: new Date().toISOString() });
  }
  await txDone(tx);
}

export async function getPhotoUrl(id) {
  const db = await openDb();
  const tx = db.transaction("photos", "readonly");
  const row = await requestToPromise(tx.objectStore("photos").get(id));
  await txDone(tx);
  return row?.blob ? URL.createObjectURL(row.blob) : null;
}

export async function addLog(entry) {
  if (entry.type === "mist") return null;
  const row = {
    id: crypto.randomUUID(),
    plantId: entry.plantId,
    type: entry.type,
    date: entry.date,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const db = await openDb();
  const tx = db.transaction("logs", "readwrite");
  tx.objectStore("logs").put(row);
  await txDone(tx);
  return row;
}

export async function upsertLog(row) {
  if (!row?.id || row.type === "mist") return null;
  const saved = {
    ...row,
    updatedAt: row.updatedAt || new Date().toISOString(),
  };
  const db = await openDb();
  const tx = db.transaction("logs", "readwrite");
  tx.objectStore("logs").put(saved);
  await txDone(tx);
  return saved;
}

export async function deleteLog(id) {
  const db = await openDb();
  const tx = db.transaction("logs", "readwrite");
  tx.objectStore("logs").delete(id);
  await txDone(tx);
}

export async function deletePhoto(id) {
  const db = await openDb();
  const tx = db.transaction("photos", "readwrite");
  tx.objectStore("photos").delete(id);
  await txDone(tx);
}

export async function listLogs(plantId) {
  const db = await openDb();
  const tx = db.transaction("logs", "readonly");
  const rows = (await requestToPromise(tx.objectStore("logs").index("plantId").getAll(plantId))) || [];
  await txDone(tx);
  rows.sort(
    (a, b) =>
      (b.date || "").localeCompare(a.date || "") || (b.createdAt || "").localeCompare(a.createdAt || "")
  );
  return rows.filter((row) => row.type !== "mist");
}

export async function listAllLogs() {
  const db = await openDb();
  const tx = db.transaction("logs", "readonly");
  const rows = (await requestToPromise(tx.objectStore("logs").getAll())) || [];
  await txDone(tx);
  return rows.filter((row) => row.type !== "mist");
}

export async function getConfig() {
  const db = await openDb();
  if (!db.objectStoreNames.contains("settings")) return null;
  const tx = db.transaction("settings", "readonly");
  const row = (await requestToPromise(tx.objectStore("settings").get("app"))) || null;
  await txDone(tx);
  return row;
}

export async function saveConfig(config, { preserveUpdatedAt = false } = {}) {
  const db = await openDb();
  const tx = db.transaction("settings", "readwrite");
  tx.objectStore("settings").put({
    id: "app",
    locations: config.locations,
    customPlantTypes: config.customPlantTypes || [],
    theme: config.theme || "light",
    schemaVersion: config.schemaVersion || SCHEMA_VERSION,
    migrationReport: config.migrationReport || null,
    updatedAt: preserveUpdatedAt && config.updatedAt ? config.updatedAt : new Date().toISOString(),
  });
  await txDone(tx);
}

async function listPhotosEncoded() {
  const db = await openDb();
  const tx = db.transaction("photos", "readonly");
  const photos = (await requestToPromise(tx.objectStore("photos").getAll())) || [];
  await txDone(tx);
  return Promise.all(
    photos.map(
      (row) =>
        new Promise((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve({ id: row.id, dataUrl: reader.result });
          reader.readAsDataURL(row.blob);
        })
    )
  );
}

export async function exportData() {
  const plants = await listPlants();
  const logs = await listAllLogs();
  const config = await getConfig();
  const photos = await listPhotosEncoded();
  return {
    version: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    plants,
    photos,
    logs,
    config: config
      ? {
          locations: config.locations,
          customPlantTypes: config.customPlantTypes || [],
          theme: config.theme || "light",
          schemaVersion: config.schemaVersion || SCHEMA_VERSION,
          migrationReport: config.migrationReport || null,
        }
      : null,
  };
}

async function writeBackup(snapshot) {
  const db = await openDb();
  if (!db.objectStoreNames.contains("backups")) return;
  const tx = db.transaction("backups", "readwrite");
  const store = tx.objectStore("backups");
  store.put({
    id: `pre-v${SCHEMA_VERSION}-${snapshot.exportedAt}`,
    createdAt: snapshot.exportedAt,
    payload: {
      version: snapshot.version,
      exportedAt: snapshot.exportedAt,
      plants: snapshot.plants,
      logs: snapshot.logs,
      config: snapshot.config,
      photoCount: snapshot.photos?.length || 0,
    },
  });
  const all = await requestToPromise(store.getAll());
  all
    .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""))
    .slice(5)
    .forEach((row) => store.delete(row.id));
  await txDone(tx);
}

export async function importData(payload) {
  if (!payload?.plants) throw new Error("Invalid backup file");
  const migrated = payload.version >= SCHEMA_VERSION && payload.config?.schemaVersion >= SCHEMA_VERSION
    ? payload
    : migratePayload(payload);
  const db = await openDb();
  const tx = db.transaction(["plants", "photos", "logs"], "readwrite");
  tx.objectStore("plants").clear();
  tx.objectStore("photos").clear();
  tx.objectStore("logs").clear();
  for (const plant of migrated.plants) tx.objectStore("plants").put(plant);
  for (const log of migrated.logs || []) {
    if (log.type === "mist") continue;
    tx.objectStore("logs").put(log);
  }
  await txDone(tx);
  for (const photo of payload.photos || []) {
    const blob = await (await fetch(photo.dataUrl)).blob();
    await savePhoto(photo.id, blob);
  }
  if (migrated.config) await saveConfig(migrated.config);
  return migrated.config?.migrationReport || null;
}

export async function migrateLocalData() {
  await loadCatalog();
  const config = await getConfig();
  const plants = await listPlants();
  if (!needsMigration(config, plants)) return config?.migrationReport || null;
  if (!plants.length && !config?.plantTypes) return null;

  const snapshot = await exportData();
  await writeBackup(snapshot);
  const migrated = migratePayload({
    plants: snapshot.plants,
    logs: snapshot.logs,
    photos: snapshot.photos,
    config: {
      locations: snapshot.config?.locations || config?.locations,
      plantTypes: config?.plantTypes || {},
      theme: snapshot.config?.theme || config?.theme,
    },
  });

  await savePlants(migrated.plants);
  const db = await openDb();
  const tx = db.transaction("logs", "readwrite");
  const logs = (await requestToPromise(tx.objectStore("logs").getAll())) || [];
  for (const log of logs) {
    if (log.type === "mist") tx.objectStore("logs").delete(log.id);
  }
  await txDone(tx);
  await saveConfig({
    ...migrated.config,
    locations: migrated.config.locations?.length ? migrated.config.locations : config?.locations || [],
    theme: migrated.config.theme || config?.theme || "light",
  });
  return migrated.report;
}

export async function nextSortOrder() {
  const plants = await listPlants();
  const max = plants.reduce((n, plant) => Math.max(n, Number(plant.sortOrder) || 0), 0);
  return max + 10;
}

export async function movePlant(id, direction, peerIds) {
  const plants = await listPlants();
  const ordered = peerIds
    ? peerIds.map((peerId) => plants.find((plant) => plant.id === peerId)).filter(Boolean)
    : plants;
  const index = ordered.findIndex((plant) => plant.id === id);
  const swapWith = direction === "up" ? index - 1 : index + 1;
  if (index < 0 || swapWith < 0 || swapWith >= ordered.length) return false;
  const a = ordered[index];
  const b = ordered[swapWith];
  const aOrder = a.sortOrder;
  a.sortOrder = b.sortOrder;
  b.sortOrder = aOrder;
  if (a.sortOrder === b.sortOrder) {
    a.sortOrder = direction === "up" ? b.sortOrder - 1 : b.sortOrder + 1;
  }
  await savePlants([a, b]);
  return true;
}
