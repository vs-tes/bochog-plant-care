import {
  changePassword,
  clearSyncSession,
  isSyncEnabled,
  loadSyncConfig,
  login,
  saveSyncConfig,
  suggestedServerUrl,
  syncNow,
} from "./sync-client.js";
import {
  deleteLog,
  deletePhoto,
  deletePlant,
  getConfig,
  getPhotoUrl,
  listAllLogs,
  listPlants,
  saveConfig,
  savePhoto,
  savePlant,
  upsertLog,
} from "./db.js";

const TOMBSTONE_KEY = "bochog-plant-tombstones";

function readTombstones() {
  try {
    return JSON.parse(localStorage.getItem(TOMBSTONE_KEY) || "[]");
  } catch {
    return [];
  }
}

function writeTombstones(rows) {
  localStorage.setItem(TOMBSTONE_KEY, JSON.stringify(rows.slice(-500)));
}

export function rememberDelete(store, id) {
  const rows = readTombstones().filter((row) => !(row.store === store && row.id === id));
  rows.push({ store, id, updatedAt: new Date().toISOString() });
  writeTombstones(rows);
}

export {
  changePassword,
  clearSyncSession,
  isSyncEnabled,
  loadSyncConfig,
  login,
  saveSyncConfig,
  suggestedServerUrl,
};

export async function runPlantSync() {
  return syncNow("plant", {
    stores: ["plants", "logs", "settings"],
    list: async (store) => {
      if (store === "plants") return listPlants();
      if (store === "logs") return listAllLogs();
      if (store === "settings") {
        const config = await getConfig();
        return config ? [config] : [];
      }
      return [];
    },
    put: async (store, row) => {
      if (store === "plants") return savePlant(row);
      if (store === "logs") return upsertLog(row);
      if (store === "settings") {
        return saveConfig({
          locations: row.locations || [],
          customPlantTypes: row.customPlantTypes || [],
          theme: row.theme || "light",
          schemaVersion: row.schemaVersion,
          migrationReport: row.migrationReport || null,
        });
      }
    },
    remove: async (store, id) => {
      if (store === "plants") return deletePlant(id);
      if (store === "logs") return deleteLog(id);
    },
    deletedSince: async (since) => readTombstones().filter((row) => !since || row.updatedAt > since),
    listPhotoMeta: async () => {
      const plants = await listPlants();
      const out = [];
      for (const plant of plants) {
        const url = await getPhotoUrl(plant.id);
        if (url) {
          out.push({ id: plant.id, updatedAt: plant.updatedAt || new Date().toISOString() });
          URL.revokeObjectURL(url);
        }
      }
      return out;
    },
    readPhoto: async (id) => {
      const url = await getPhotoUrl(id);
      if (!url) return null;
      const blob = await fetch(url).then((r) => r.blob());
      URL.revokeObjectURL(url);
      return blob;
    },
    putPhoto: async (id, blob) => savePhoto(id, blob),
    removePhoto: async (id) => deletePhoto(id),
  });
}
