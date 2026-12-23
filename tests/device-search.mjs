import assert from "node:assert/strict";
import { buildDeviceSearchItems, deviceSearchKind, filterDeviceSearchItems, hasSearchDevice, matchesDeviceText, normalizeDeviceSearch, rankDeviceSearchResults, searchDeviceKeys } from "../src/lib/device-search.js";
import { buildInterfaceRoutes, filterInterfaceGroups } from "../src/lib/interface-routes.js";
import { buildInterfaceReport, filterInterfaceReport } from "../src/lib/interface-report.js";
import { buildInterfaceTopology } from "../src/lib/interface-topology.js";
import { deviceSearchFixture } from "./device-search-fixture.mjs";
let passed = 0;
const check = (name, test) => { test(); passed++; console.log("OK   ", name); };
const data = deviceSearchFixture(), original = JSON.stringify(data), items = buildDeviceSearchItems(data);
check("normalisasi huruf/Unicode/spasi/hubung/underscore tanpa mengganti nama tersimpan", () => {
  assert.equal(normalizeDeviceSearch("  ＯＤＰ－ＮＡＭＡ＿ＳＡＭＡ  "), "odp nama sama");
  assert.equal(items.find(item => item.key === "odp-1").name, "ODP-NAMA-SAMA");
});
check("hanya ODC/ODP, seluruh ID termasuk tanpa GPS dan nama sama dipertahankan", () => {
  assert.equal(items.length, data.odcs.length + data.odps.length);
  assert.ok(items.every(item => ["odc", "odp"].includes(item.kind)));
  assert.ok(items.some(item => item.key === "odp-99"));
  assert.equal(new Set(items.map(item => item.key)).size, items.length);
});
check("kode jenis menemukan perangkat bernama bebas, tidak ikut induk dengan jenis berbeda", () => {
  const custom = buildDeviceSearchItems({ odcs: [{ id: 1, name: "ODP sebagai nama kabinet" }], odps: [{ id: 1, name: "Tiang sekolah" }] });
  assert.deepEqual(filterDeviceSearchItems(custom, "odp").map(item => item.key), ["odp-1"]);
  assert.deepEqual(filterDeviceSearchItems(custom, "odc").map(item => item.key), ["odc-1"]);
  assert.equal(deviceSearchKind("olt"), "");
});
check("lokasi/kabel/induk dapat dicari dan query literal bukan regex", () => {
  assert.ok(filterDeviceSearchItems(items, "tiang depan").some(item => item.key === "odp-4"));
  assert.ok(filterDeviceSearchItems(items, "OLT-C320").some(item => item.key === "odc-3"));
  assert.ok(filterDeviceSearchItems(items, "48 core").length);
  assert.equal(filterDeviceSearchItems(items, ".*").length, 0);
});
check("urutan nama tepat/prefix/isi/konteks dan angka alami tidak mengurut ulang input", () => {
  const sample = [{ key: "a", kind: "odp", id: 1, name: "Konteks", searchText: "odp 2" },
    { key: "b", kind: "odp", id: 2, name: "ODP-20" }, { key: "c", kind: "odp", id: 3, name: "ODP-2" },
    { key: "d", kind: "odp", id: 4, name: "X-ODP-2" }, { key: "e", kind: "odp", id: 5, name: "ODP-21" }];
  assert.deepEqual(rankDeviceSearchResults(sample, "odp 2").map(item => item.key), ["c", "b", "e", "d", "a"]);
  assert.deepEqual(sample.map(item => item.key), ["a", "b", "c", "d", "e"]);
});
check("nama markup aman diperlakukan sebagai teks literal pencarian", () => {
  assert.deepEqual(filterDeviceSearchItems(items, "</name><script>").map(item => item.key), ["odp-2"]);
  assert.ok(matchesDeviceText("core 7", "Core 7 Biru"));
});
const routes = buildInterfaceRoutes(data), report = buildInterfaceReport(data);
check("saran pada interface hanya ID yang benar-benar terdapat pada jalurnya", () => {
  const groups = filterInterfaceGroups(routes.groups, { oltId: 1, portId: 11 });
  const keys = searchDeviceKeys(groups);
  assert.ok(keys.has("odp-1") && keys.has("odc-2"));
  assert.ok(!keys.has("odp-99") && !keys.has("odc-99"));
});
check("pemilihan ID ODP bernama sama tidak mencampur dua interface/OLT", () => {
  assert.deepEqual(filterInterfaceGroups(routes.groups, { device: { kind: "odp", id: 99 } }).map(group => group.port?.id), [21]);
  assert.deepEqual(filterInterfaceReport(report.items, { device: { kind: "odp", id: 99 } }).map(item => item.port?.id), [21]);
  assert.ok(!filterInterfaceGroups(routes.groups, { device: { kind: "odp", id: 1 } }).some(group => group.port?.id === 21));
});
check("ODC downstream mengikuti bukti ID jalur, bukan kesamaan nama kabinet", () => {
  assert.ok(filterInterfaceGroups(routes.groups, { device: { kind: "odc", id: 2 } }).some(group => group.odc.id === 1));
  assert.equal(filterInterfaceGroups(routes.groups, { device: { kind: "odc", id: 99 } }).length, 0);
  assert.ok(!hasSearchDevice(routes.groups[0], { kind: "olt", id: 1 }));
});
check("query ODP/ODC saja dan normalisasi nama tetap bekerja pada jalur/laporan", () => {
  assert.ok(filterInterfaceGroups(routes.groups, { query: "ＯＤＰ" }).length);
  assert.ok(filterInterfaceReport(report.items, { query: "odp nama sama" }).length);
  assert.ok(filterInterfaceGroups(routes.groups, { query: "core 1" }).length);
});
check("graf menyimpan ID perangkat pada setiap salinan jalur dan perangkat terpisah", () => {
  const graph = buildInterfaceTopology({ groups: routes.groups, unconnectedOdcs: routes.unconnectedOdcs, unconnectedOdps: routes.unconnectedOdps, odcs: data.odcs });
  const copies = graph.nodes.filter(node => node.deviceKey === "odp-1");
  assert.ok(copies.length > 1);
  assert.equal(new Set(copies.map(node => node.id)).size, copies.length);
  assert.ok(graph.nodes.some(node => node.deviceKey === "odc-99"));
  assert.ok(graph.nodes.some(node => node.deviceKey === "odp-99"));
});
check("pencarian/sort/filter/graf tidak memutasi snapshot sumber", () => assert.equal(JSON.stringify(data), original));
console.log(`\nPENCARIAN ODC/ODP LOGIKA: ${passed} pemeriksaan lulus.\n`);
