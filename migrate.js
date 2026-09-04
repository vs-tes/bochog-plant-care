/**
 * One-time (idempotent) migration: split Plant Type from Plant Name,
 * assign sortOrder, drop mist schedules, and map old presets to categories.
 */
import { builtInTypes, MISC_TYPE_ID } from "./knowledge.js";

export const SCHEMA_VERSION = 4;

const OLD_PRESET_TO_TYPE = {
  aloe: "succulents",
  calathea: "calathea-maranta",
  jade: "succulents",
  ivy: "miscellaneous",
  altissima: "ficus",
  microcarpa: "ficus",
  rubberIndoor: "ficus",
  orchid: "orchids",
  dieffenbachia: "miscellaneous",
  birkin: "philodendrons",
  pothos: "pothos",
  rubber: "ficus",
  snake: "sansevierias",
  yucca: "succulents",
  alocasia: "miscellaneous",
  maranta: "calathea-maranta",
  bamboo: "dracaenas",
};

function normalize(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function scoreType(haystack, type) {
  const text = normalize(haystack);
  if (!text) return 0;
  let score = 0;
  const label = normalize(type.label);
  if (label && (text === label || text.includes(label))) score += 8;
  for (const alias of type.aliases || []) {
    const needle = normalize(alias);
    if (!needle) continue;
    if (text === needle) score += 10;
    else if (text.includes(needle)) score += needle.length >= 5 ? 6 : 4;
  }
  for (const species of type.species || []) {
    const names = [species.name, ...(species.alsoKnownAs || [])];
    for (const name of names) {
      const needle = normalize(name);
      if (needle && text.includes(needle)) score += 7;
    }
  }
  return score;
}

export function inferPlantType(plant, oldPresets = {}) {
  const knownIds = new Set(builtInTypes().map((type) => type.id));
  const existing = String(plant.plantType || "").trim();
  if (knownIds.has(existing)) {
    return { typeId: existing, confidence: "high", reason: "Already a standard category" };
  }

  if (OLD_PRESET_TO_TYPE[existing]) {
    return {
      typeId: OLD_PRESET_TO_TYPE[existing],
      confidence: "high",
      reason: `Mapped old preset “${existing}”`,
    };
  }

  const preset = oldPresets[existing];
  const haystack = [plant.name, existing, preset?.label, preset?.category].filter(Boolean).join(" ");
  let best = { typeId: MISC_TYPE_ID, score: 0, label: "Miscellaneous Houseplants" };
  let second = 0;
  for (const type of builtInTypes()) {
    const score = scoreType(haystack, type);
    if (score > best.score) {
      second = best.score;
      best = { typeId: type.id, score, label: type.label };
    } else if (score > second) {
      second = score;
    }
  }

  if (best.score >= 6 && best.score - second >= 2) {
    return {
      typeId: best.typeId,
      confidence: best.score >= 8 ? "high" : "medium",
      reason: `Matched “${best.label}” from name/category text`,
    };
  }

  return {
    typeId: MISC_TYPE_ID,
    confidence: best.score > 0 ? "uncertain" : "fallback",
    reason: best.score > 0 ? `Weak match; using Miscellaneous Houseplants` : "No category match",
  };
}

function customTypesFromOldPresets(oldPresets = {}) {
  const knownKeys = new Set(Object.keys(OLD_PRESET_TO_TYPE));
  const custom = [];
  for (const [key, preset] of Object.entries(oldPresets)) {
    if (knownKeys.has(key)) continue;
    const label = String(preset?.label || key).trim();
    if (!label) continue;
    custom.push({
      id: `custom-${key}`.replace(/[^a-z0-9-]+/gi, "-").toLowerCase(),
      label,
      migratedFrom: key,
    });
  }
  return custom;
}

export function migratePayload(payload) {
  const plantsIn = payload.plants || [];
  const oldPresets = payload.config?.plantTypes || {};
  const fromPresets = customTypesFromOldPresets(oldPresets);
  const existingCustom = payload.config?.customPlantTypes || [];
  const customPlantTypes = [...existingCustom];
  for (const item of fromPresets) {
    if (!customPlantTypes.some((type) => type.id === item.id || type.label.toLowerCase() === item.label.toLowerCase())) {
      customPlantTypes.push(item);
    }
  }
  const customByOldKey = new Map(customPlantTypes.map((item) => [item.migratedFrom, item.id]));
  const report = {
    migratedAt: new Date().toISOString(),
    plantCount: plantsIn.length,
    mapped: [],
    uncertain: [],
    unmatched: [],
    customTypesAdded: customPlantTypes.map((item) => item.label),
    mistFieldsRemoved: 0,
  };

  const plants = plantsIn.map((plant, index) => {
    const inferred = inferPlantType(plant, oldPresets);
    let typeId = inferred.typeId;
    if (customByOldKey.has(plant.plantType) && inferred.confidence !== "high") {
      typeId = customByOldKey.get(plant.plantType);
    }
    const row = {
      mappedName: plant.name || oldPresets[plant.plantType]?.label || "Unnamed plant",
      fromType: plant.plantType || "",
      toType: typeId,
      confidence: inferred.confidence,
      reason: inferred.reason,
    };
    report.mapped.push(row);
    if (inferred.confidence === "uncertain") report.uncertain.push(row);
    if (inferred.confidence === "fallback") report.unmatched.push(row);

    const next = { ...plant };
    if ("mistEveryDays" in next || "lastMisted" in next) report.mistFieldsRemoved += 1;
    delete next.mistEveryDays;
    delete next.lastMisted;
    next.plantType = typeId;
    next.name = String(plant.name || oldPresets[plant.plantType]?.label || "Unnamed plant").trim();
    next.sortOrder = Number.isFinite(plant.sortOrder) ? plant.sortOrder : (index + 1) * 10;
    next.updatedAt = plant.updatedAt || new Date().toISOString();
    return next;
  });

  const logs = (payload.logs || []).filter((entry) => entry.type !== "mist");
  const config = {
    locations: payload.config?.locations || [],
    customPlantTypes,
    theme: payload.config?.theme || "light",
    schemaVersion: SCHEMA_VERSION,
    migrationReport: report,
  };

  return { plants, logs, photos: payload.photos || [], config, report };
}

export function needsMigration(config, plants = []) {
  if (!config || config.schemaVersion < SCHEMA_VERSION) return true;
  return plants.some((plant) => plant.sortOrder == null || plant.mistEveryDays != null);
}
