/**
 * Offline plant-care knowledge.
 * Loaded from knowledge/catalog.json and kept separate from user plant records.
 * Species entries may later include careOverrides without changing the lookup API.
 */

let catalog = null;
let loadPromise = null;

export const MISC_TYPE_ID = "miscellaneous";
export const ADD_CUSTOM_TYPE_VALUE = "__add_custom_type__";

export async function loadCatalog() {
  if (catalog) return catalog;
  if (!loadPromise) {
    loadPromise = fetch("./knowledge/catalog.json")
      .then((res) => {
        if (!res.ok) throw new Error("Could not load plant knowledge catalog");
        return res.json();
      })
      .then((data) => hydrateCatalog(data))
      .catch((error) => {
        loadPromise = null;
        throw error;
      });
  }
  return loadPromise;
}

export function getCatalog() {
  return catalog;
}

/** Used by migration after the catalog JSON is loaded. */
export function hydrateCatalog(data) {
  catalog = data;
  return catalog;
}

export function builtInTypes() {
  return catalog?.types || [];
}

export function getTypeById(id) {
  if (!id || !catalog) return null;
  return catalog.types.find((type) => type.id === id) || null;
}

export function typeLabel(id, customTypes = []) {
  const builtIn = getTypeById(id);
  if (builtIn) return builtIn.label;
  const custom = customTypes.find((type) => type.id === id);
  return custom?.label || "Miscellaneous Houseplants";
}

/**
 * Category-level profile, with optional species overrides when a plant name matches.
 * Ready for future per-cultivar care without changing callers.
 */
export function getCareProfile(typeId, plantName = "", customTypes = []) {
  const type = getTypeById(typeId);
  if (!type) {
    const custom = customTypes.find((item) => item.id === typeId);
    const fallback = getTypeById(MISC_TYPE_ID);
    if (!fallback) return null;
    if (custom) {
      return {
        ...fallback,
        id: custom.id,
        label: custom.label,
        custom: true,
      };
    }
    return fallback;
  }
  const needle = String(plantName || "").trim().toLowerCase();
  const species = needle
    ? (type.species || []).find((item) => {
        const names = [item.name, ...(item.alsoKnownAs || [])].map((n) => n.toLowerCase());
        return names.includes(needle);
      })
    : null;
  if (!species?.careOverrides) {
    return { ...type, matchedSpecies: species || null };
  }
  return {
    ...type,
    ...species.careOverrides,
    care: { ...type.care, ...(species.careOverrides.care || {}) },
    maintenance: { ...type.maintenance, ...(species.careOverrides.maintenance || {}) },
    troubleshooting: { ...type.troubleshooting, ...(species.careOverrides.troubleshooting || {}) },
    education: { ...type.education, ...(species.careOverrides.education || {}) },
    defaults: { ...type.defaults, ...(species.careOverrides.defaults || {}) },
    matchedSpecies: species,
  };
}

export function speciesNamesForType(typeId) {
  return (getTypeById(typeId)?.species || []).map((item) => item.name);
}

export function allTypeOptions(customTypes = []) {
  const builtIn = builtInTypes().map((type) => ({
    id: type.id,
    label: type.label,
    custom: false,
  }));
  const custom = (customTypes || []).map((type) => ({
    id: type.id,
    label: type.label,
    custom: true,
  }));
  return [...builtIn, ...custom];
}
