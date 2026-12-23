import { getCableInfo } from "./fiber.js";

export const DEVICE_SEARCH_PAGE_SIZE = 20;
const naturalNames = new Intl.Collator("id", { numeric: true, sensitivity: "base" });

// Pencarian lokal; tidak mengganti nama/ID yang disimpan pada inventaris.
export function normalizeDeviceSearch(value) {
  return String(value ?? "").normalize("NFKC").toLowerCase()
    .replace(/[\s_-]+/gu, " ").trim();
}
export function deviceSearchKind(value) {
  const q = normalizeDeviceSearch(value);
  return q === "odc" || q === "odp" ? q : "";
}
export function matchesDeviceText(query, ...fields) {
  const q = normalizeDeviceSearch(query);
  return !q || fields.some(field => normalizeDeviceSearch(field).includes(q));
}
export function filterDeviceSearchItems(items, query) {
  const q = normalizeDeviceSearch(query), kind = deviceSearchKind(query);
  return items.filter(item => (!kind || item.kind === kind) &&
    (!q || !!kind || normalizeDeviceSearch(item.searchText).includes(q)));
}
export function rankDeviceSearchResults(items, query) {
  const q = normalizeDeviceSearch(query);
  const rank = item => {
    const name = normalizeDeviceSearch(item.name);
    return name === q ? 0 : name.startsWith(q) ? 1 : name.includes(q) ? 2 : 3;
  };
  return items.map(item => ({ item, rank: rank(item) }))
    .sort((a, b) => a.rank - b.rank || naturalNames.compare(String(a.item.name), String(b.item.name)) ||
      a.item.kind.localeCompare(b.item.kind) || a.item.id - b.item.id)
    .map(result => result.item);
}

// Hanya ODC/ODP. Nama induk adalah konteks inventaris, bukan bukti asal fisik.
export function buildDeviceSearchItems({ odcs = [], odps = [], olts = [] } = {}) {
  const odcById = new Map(odcs.map(row => [Number(row.id), row]));
  const oltById = new Map(olts.map(row => [Number(row.id), row]));
  return [["odc", odcs], ["odp", odps]].flatMap(([kind, records]) => records.map(record => {
    const parentName = kind === "odc"
      ? record.olt_name || oltById.get(Number(record.olt_id))?.name || ""
      : record.odc_name || odcById.get(Number(record.odc_id))?.name || "";
    const name = record.name || `${kind.toUpperCase()} belum bernama`;
    return {
      key: `${kind}-${record.id}`, kind, id: Number(record.id), name, record,
      parentName, location: record.location || "",
      searchText: normalizeDeviceSearch([kind, name, parentName, record.location,
        getCableInfo(record.cable_type)?.label || record.cable_type].filter(Boolean).join(" ")),
    };
  }));
}

// Gunakan bukti ID dari mesin jalur; tidak mencocokkan nama atau induk inventaris.
export function hasSearchDevice(group, device) {
  if (!device) return true;
  if (device.kind === "odc") return !!group.odcIds?.has(Number(device.id));
  if (device.kind === "odp") return !!group.odpIds?.has(Number(device.id));
  return false;
}
export function searchDeviceKeys(groups) {
  const keys = new Set();
  for (const group of groups) {
    for (const id of group.odcIds || []) keys.add(`odc-${id}`);
    for (const id of group.odpIds || []) keys.add(`odp-${id}`);
  }
  return keys;
}
