import {
  changePassword,
  clearSyncSession,
  isStandalone,
  isSyncEnabled,
  loadSyncConfig,
  login,
  normalizeStoredConfig,
  saveSyncConfig,
  syncNow,
} from "./sync-client.js";
import {
  deleteLog,
  deletePhoto,
  deletePlant,
  getConfig,
  listAllLogs,
  listDirtyPhotos,
  listPhotoStamps,
  listPlants,
  markPhotoClean,
  readPhotoBlob,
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
  isStandalone,
  isSyncEnabled,
  loadSyncConfig,
  login,
  normalizeStoredConfig,
  saveSyncConfig,
};

export async function runPlantSync(options) {
  return syncNow(
    "plant",
    {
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
        if (store === "plants") return savePlant(row, { preserveUpdatedAt: true });
        if (store === "logs") return upsertLog(row);
        if (store === "settings") {
          return saveConfig(
            {
              locations: row.locations || [],
              customPlantTypes: row.customPlantTypes || [],
              theme: row.theme || "light",
              schemaVersion: row.schemaVersion,
              migrationReport: row.migrationReport || null,
              updatedAt: row.updatedAt,
            },
            { preserveUpdatedAt: true }
          );
        }
      },
      remove: async (store, id) => {
        if (store === "plants") return deletePlant(id);
        if (store === "logs") return deleteLog(id);
      },
      deletedSince: async (since) => readTombstones().filter((row) => !since || row.updatedAt > since),
      listPhotoStamps,
      listDirtyPhotos,
      readPhoto: readPhotoBlob,
      putPhoto: (id, blob, updatedAt) => savePhoto(id, blob, updatedAt, { dirty: false }),
      markPhotoClean,
      removePhoto: deletePhoto,
    },
    options
  );
}
