import assert from "node:assert/strict";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import App from "../src/App.jsx";
import { AuthProvider } from "../src/lib/auth.jsx";
import { setMemToken } from "../src/lib/api.js";
import { deviceSearchFixture } from "./device-search-fixture.mjs";

export async function run() {
  const originalFetch = globalThis.fetch, originalError = console.error, originalBlobUrl = URL.createObjectURL, originalRevoke = URL.revokeObjectURL;
  const errors = [], calls = [], downloads = [];
  let root, host, data, role = "user", failLoad = false, passed = 0;
  console.error = (...args) => { if (errors.length < 30) errors.push(args.map(String).join(" ")); };
  URL.createObjectURL = blob => { downloads.push(blob); return `blob:device-search-test-${downloads.length}`; };
  URL.revokeObjectURL = () => {};
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(String(input), "http://device-search.test"), method = options.method || "GET";
    calls.push({ path: url.pathname + url.search, method });
    assert.equal(method, "GET", "Pencarian tidak boleh melakukan write");
    if (failLoad && url.pathname === "/api/odps") return Response.json({ error: "Snapshot pencarian gagal" }, { status: 503 });
    if (url.pathname === "/api/me") return Response.json({ user: { id: 7, email: "search@synthetic.test", full_name: "Pembaca UJI", role } });
    const keys = { "feeder-ports": "feederPorts", "interface-mappings": "interfaceMappings" };
    const key = keys[url.pathname.slice(5)] || url.pathname.slice(5);
    let result = key === "laporan" || key === "cards" ? [] : data[key];
    assert.ok(Array.isArray(result), `Mock endpoint belum ada: ${url.pathname}`);
    for (const field of ["odc_id", "odp_id", "olt_id", "source"])
      if (url.searchParams.has(field)) result = result.filter(row => String(row[field]) === url.searchParams.get(field));
    return Response.json(result);
  };
  const delay = (ms = 15) => new Promise(resolve => setTimeout(resolve, ms));
  async function wait(check, message) {
    const end = Date.now() + 5000;
    while (Date.now() < end) { if (check()) return; await delay(); }
    throw Error(`${message}; ${host?.textContent.slice(-1100)}`);
  }
  const search = () => host.querySelector('[role="combobox"]');
  const choices = () => [...host.querySelectorAll('[data-device-search-key]')];
  const button = text => [...host.querySelectorAll("button")].find(node => node.textContent.trim() === text);
  function click(node) { assert.ok(node, "Elemen klik harus tersedia"); node.click(); }
  async function fill(input, value) {
    assert.ok(input, "Field harus tersedia");
    const proto = input.tagName === "SELECT" ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(input, String(value));
    input.dispatchEvent(new window.Event(input.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
    await delay();
  }
  async function query(value) { search().focus(); await fill(search(), value); await wait(() => search().getAttribute("aria-expanded") === "true", "Saran belum terbuka"); }
  async function pick(key) {
    click(host.querySelector(`[data-device-search-key="${key}"]`));
    await wait(() => search().getAttribute("aria-expanded") === "false", "Saran belum ditutup");
    await delay(25);
  }
  async function key(value, extra = {}) {
    search().dispatchEvent(new window.KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, ...extra }));
    await delay(25);
  }
  async function mount(route, { nextRole = "user", setup, strict = false } = {}) {
    root?.unmount(); host?.remove(); data = deviceSearchFixture(); setup?.(data); failLoad = false; role = nextRole;
    setMemToken("synthetic-device-search-token");
    host = document.createElement("div"); document.body.append(host); root = createRoot(host);
    const page = <MemoryRouter initialEntries={[route]}><AuthProvider><App /></AuthProvider></MemoryRouter>;
    root.render(strict ? <StrictMode>{page}</StrictMode> : page);
    await wait(() => host.querySelector("h1") && (search() || route.startsWith("/mapping") || route.startsWith("/olt")), "Halaman belum siap");
    if (route === "/laporan") await wait(() => host.querySelector('[data-report-group]'), "Laporan belum siap");
    if (/^\/(odc|odp)$/.test(route)) await wait(() => host.querySelector('[data-device-row="99"]'), "Inventaris belum siap");
  }
  async function check(name, test) { console.log("TEST ", name); await test(); passed++; console.log("OK   ", name); }
  const selectedReport = () => host.querySelector("#laporan-hasil");
  async function reportTab(label) {
    const tab = button(label);
    click(tab);
    await wait(() => tab.getAttribute("aria-selected") === "true", "Tab laporan belum aktif");
  }
  try {
    for (const kind of ["odc", "odp"]) {
      await check(`${kind.toUpperCase()}: kode jenis, 20 opsi/halaman dan tanpa request saat mengetik`, async () => {
        await mount(`/${kind}`, { setup: fixture => {
          const list = fixture[`${kind}s`];
          for (let i = 0; i < 65; i++) list.push({ ...list[0], id: 1000 + i, name: `${kind.toUpperCase()}-PANJANG-${String(i).padStart(3, "0")}` });
        } });
        const count = calls.length;
        await query(kind);
        assert.equal(choices().length, 20);
        assert.ok(choices().every(node => node.dataset.deviceSearchKey.startsWith(kind)));
        assert.equal(calls.length, count);
        assert.ok(!host.querySelector("[data-device-editor]"));
        await key("End");
        const active = document.getElementById(search().getAttribute("aria-activedescendant"));
        assert.ok(active);
        const id = Number(active.dataset.deviceSearchKey.split("-")[1]);
        await key("Enter");
        await wait(() => host.querySelector('h2[data-device-id]')?.dataset.deviceId === String(id) && document.activeElement === host.querySelector('h2[data-device-id]'), "Keyboard belum membuka/fokus input ID tepat");
        assert.ok(!host.querySelector('[role="dialog"]'));
      });
      await check(`${kind.toUpperCase()}: nama sama memilih ID 99 dan tetap baca-saja`, async () => {
        await mount(`/${kind}`);
        const duplicateName = data[`${kind}s`].find(row => row.id === 99).name;
        await query(duplicateName);
        assert.equal(choices().length, 2);
        assert.match(choices()[1].textContent, /Rekaman ID 99/);
        await pick(`${kind}-99`);
        await wait(() => host.querySelector('h2[data-device-id]')?.dataset.deviceId === "99", "Nama sama memilih rekaman lain");
        assert.equal(search().value, duplicateName);
        assert.ok(host.querySelector('[data-device-editor]').textContent.includes("Mode baca"));
        assert.ok(!button(`Tambah ${kind.toUpperCase()}`));
      });
    }
    await check("paginasi saran maju/mundur tanpa fetch dan tanpa menghilangkan ID", async () => {
      await mount("/odp", { setup: fixture => {
        for (let i = 0; i < 45; i++) fixture.odps.push({ ...fixture.odps[0], id: 1000 + i, name: `Tiang halaman ${i + 1}` });
      } });
      const count = calls.length;
      await query("odp");
      const first = choices().map(node => node.dataset.deviceSearchKey);
      click(host.querySelector('[aria-label="Hasil pencarian berikutnya"]')); await delay();
      assert.equal(choices().length, 20);
      assert.ok(choices().every(node => !first.includes(node.dataset.deviceSearchKey)));
      click(host.querySelector('[aria-label="Hasil pencarian sebelumnya"]')); await delay();
      assert.deepEqual(choices().map(node => node.dataset.deviceSearchKey), first);
      assert.equal(calls.length, count);
    });
    await check("nama tepat OLT/ODC/ODP tidak menyembunyikan perangkat jenis lain yang dipilih", async () => {
      for (const [kind, name] of [["odp", "ODC"], ["odp", "OLT"], ["odc", "ODP"]]) {
        await mount(`/${kind}`, { setup: fixture => { fixture[`${kind}s`].find(row => row.id === 99).name = name; } });
        await query(kind); await pick(`${kind}-99`);
        await wait(() => host.querySelector('h2[data-device-id]')?.dataset.deviceId === "99", "Nama kode jenis tidak membuka input");
        assert.ok(host.querySelector('[data-device-row="99"]'), "Autofill nama menyembunyikan baris yang dipilih");
      }
    });
    await check("modal inventaris memblokir saran dan membatalkan fokus ke latar", async () => {
      await mount("/odc", { nextRole: "admin" });
      await query("odc");
      click(host.querySelector('[data-device-search-key="odc-99"]'));
      click(button("Tambah ODC"));
      await wait(() => host.querySelector('[role="dialog"]'), "Modal belum terbuka");
      await delay(50);
      const dialog = host.querySelector('[role="dialog"]');
      assert.ok(search().disabled);
      assert.equal(choices().length, 0);
      assert.ok(dialog.contains(document.activeElement), "Fokus modal direbut hasil pencarian");
      click(dialog.querySelector('[aria-label="Tutup"]'));
      await wait(() => !host.querySelector('[role="dialog"]'), "Modal belum tertutup");
      assert.ok(!search().disabled);
    });
    await check("ketikan baru membatalkan fokus pencarian sebelumnya tanpa modal/write", async () => {
      await mount("/odp");
      await query("odp");
      click(host.querySelector('[data-device-search-key="odp-1"]'));
      await delay(5);
      search().focus();
      await fill(search(), "tidak ada hasil");
      await delay(45);
      assert.ok(document.activeElement === search(), "Ketikan baru kehilangan fokus");
      assert.equal(choices().length, 0);
      await key("Enter");
      assert.equal(host.querySelector('h2[data-device-id]')?.dataset.deviceId, "1");
      await key("Escape");
      assert.equal(search().getAttribute("aria-expanded"), "false");
    });
    await check("Alur Core: nama sama memilih ID tepat dan menampilkan jalur tanpa fetch", async () => {
      await mount("/");
      const count = calls.length;
      await query("odp nama sama");
      assert.equal(choices().length, 2);
      await pick("odp-99");
      const result = host.querySelector('[aria-label="Hasil pencarian Alur Core"]');
      assert.equal(result.dataset.searchDevice, "odp-99");
      await wait(() => document.activeElement === result, "Hasil Alur Core belum difokuskan");
      assert.ok(result.textContent.includes("OLT-C320"));
      assert.ok(!result.textContent.includes("OLT-C300"));
      assert.equal(calls.length, count);
    });
    await check("Alur Core: saran mengikuti interface, bukan induk/nama yang kebetulan sama", async () => {
      await mount("/?olt=1&interface=11");
      await query("odp");
      assert.ok(choices().some(node => node.dataset.deviceSearchKey === "odp-3"));
      assert.ok(!choices().some(node => node.dataset.deviceSearchKey === "odp-99"));
      await fill(search(), "core 1");
      assert.ok(host.querySelector('[aria-label="Hasil pencarian Alur Core"]').textContent.includes("SPL-UJI-ROOT"));
      assert.ok(host.querySelector(".device-search-empty").textContent.includes("tetap mengikuti pencarian teks"));
    });
    await check("Alur Core: tanpa jalur tetap dijelaskan tanpa membuat sumber interface", async () => {
      await mount("/");
      await query("odp"); await pick("odp-4");
      const result = host.querySelector('[data-search-device="odp-4"]');
      assert.ok(result.textContent.includes("Perangkat belum memiliki jalur"));
      assert.ok(!result.textContent.includes("GPON"));
    });
    await check("Diagram: pilih ODP langsung menyorot ID dan membuka rincian; pilih ulang bekerja", async () => {
      await mount("/");
      click(button("Diagram"));
      await query("odp"); await pick("odp-1");
      await wait(() => host.querySelector('[data-diagram-device-key="odp-1"][aria-pressed="true"]'), "Diagram belum memilih ID yang benar");
      assert.ok(host.textContent.includes("Alur core sampai ke sini"));
      assert.ok(!host.querySelector('[data-diagram-device-key="odp-99"]'));
      click(button("Hapus sorotan"));
      await wait(() => !host.querySelector('[aria-pressed="true"]'), "Sorotan belum dihapus");
      await query("odp"); await pick("odp-1");
      await wait(() => host.querySelector('[data-diagram-device-key="odp-1"][aria-pressed="true"]'), "Pilihan ulang tidak membuka rincian");
    });
    await check("Laporan interface: ID nama sama, rincian langsung terbuka dan CSV mengikuti pilihan", async () => {
      await mount("/laporan");
      const count = calls.length;
      await query("odp nama sama"); await pick("odp-99");
      assert.equal(selectedReport().dataset.searchDevice, "odp-99");
      await wait(() => document.activeElement === selectedReport(), "Hasil laporan belum difokuskan");
      assert.deepEqual([...host.querySelectorAll('[data-report-group]')].map(node => node.dataset.reportGroup), ["port-21"]);
      assert.ok(host.querySelector('[data-report-group]').open);
      click(button("CSV")); await delay();
      const csv = await downloads.at(-1).text();
      assert.ok(csv.includes("OLT-C320") && csv.includes("ODP-NAMA-SAMA"));
      assert.ok(!csv.includes("OLT-C300"));
      assert.equal(calls.length, count);
    });
    await check("PDF hasil pilihan nama sama memakai ID/filter yang sama dengan CSV", async () => {
      click(button("Lihat PDF"));
      await wait(() => host.querySelector('[role="dialog"]'), "Pratinjau PDF belum dibuat");
      const blob = downloads.at(-1);
      assert.ok(search().disabled, "Pencarian latar harus dinonaktifkan selama pratinjau PDF");
      assert.equal(blob.type, "application/pdf");
      const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
      const task = getDocument({ data: new Uint8Array(await blob.arrayBuffer()), useSystemFonts: true });
      const pdf = await task.promise;
      let text = "";
      try {
        for (let page = 1; page <= pdf.numPages; page++) text += (await (await pdf.getPage(page)).getTextContent()).items.map(item => item.str).join(" ");
      } finally { await task.destroy(); }
      assert.ok(text.includes("OLT-C320") && text.includes("Rekaman ID 99") && text.includes("ODP-NAMA-SAMA"));
      assert.ok(!text.includes("OLT-C300"));
      window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await wait(() => !host.querySelector('[role="dialog"]'), "Pratinjau PDF belum ditutup");
    });
    await check("Laporan interface: pilihan multi-jalur membuka semua rincian dan filter sumber tetap dihormati", async () => {
      await query("odp"); await pick("odp-1");
      assert.ok(host.querySelectorAll('[data-report-group]').length > 1);
      assert.ok([...host.querySelectorAll('[data-report-group]')].every(node => node.open));
      host.querySelectorAll('[data-report-group]').forEach(node => { node.open = false; });
      await query("ODP-NAMA-SAMA"); await pick("odp-1");
      assert.ok([...host.querySelectorAll('[data-report-group]')].every(node => node.open), "Pilih ulang harus membuka rincian yang dilipat manual");
      await fill(host.querySelector('[aria-label="OLT laporan interface"]'), "1");
      await query("odp");
      assert.ok(!choices().some(node => node.dataset.deviceSearchKey === "odp-99"));
      assert.ok(!choices().some(node => node.dataset.deviceSearchKey === "odp-4"));
    });
    await check("Laporan Alur ODC: memilih ODP menyeleksi tujuan ID tepat, bukan nama duplikat", async () => {
      await mount("/laporan"); await reportTab("Alur Core ODC");
      await query("odp nama sama"); await pick("odp-99");
      assert.equal(selectedReport().dataset.searchDevice, "odp-99");
      const rows = [...host.querySelectorAll('[data-report-odp]')];
      assert.equal(rows.length, 1);
      assert.equal(rows[0].dataset.reportOdp, "99");
      assert.equal(rows[0].dataset.reportOdc, "3");
    });
    await check("Laporan Power ODP: ID tepat termasuk tanpa GPS; ODC tetap filter inventaris", async () => {
      await mount("/laporan"); await reportTab("Power ODP");
      await query("odp nama sama"); await pick("odp-99");
      assert.deepEqual([...host.querySelectorAll('[data-power-odp]')].map(node => node.dataset.powerOdp), ["99"]);
      await query("odc"); await pick("odc-1");
      assert.deepEqual([...host.querySelectorAll('[data-power-odp]')].map(node => node.dataset.powerOdp).sort(), ["1", "2"]);
      assert.ok(selectedReport().textContent.includes("bukan bukti sumber fisik"));
      await query("core 7");
      assert.equal(selectedReport().dataset.searchDevice, "");
      assert.deepEqual([...host.querySelectorAll('[data-power-odp]')].map(node => node.dataset.powerOdp), ["2"]);
    });
    await check("nama markup tetap teks, hasil kosong/IME tidak memilih ID lain", async () => {
      await mount("/");
      await query("</name><script>");
      assert.equal(choices().length, 1);
      assert.equal(host.querySelectorAll('.device-search script,.device-search img').length, 0);
      search().dispatchEvent(new window.CompositionEvent("compositionstart", { bubbles: true }));
      await key("Enter");
      assert.equal(host.querySelector('[data-search-device]').dataset.searchDevice, "");
      search().dispatchEvent(new window.CompositionEvent("compositionend", { bubbles: true }));
      await key("Enter");
      await wait(() => host.querySelector('[data-search-device]').dataset.searchDevice === "odp-2", "Nama markup tidak dapat dipilih");
      await query("tidak ada perangkat"); await key("Enter");
      assert.equal(host.querySelector('[data-search-device]').dataset.searchDevice, "");
    });
    await check("reload gagal membatalkan saran/pilihan dan menonaktifkan ekspor stale", async () => {
      await mount("/laporan");
      await query("odp"); await pick("odp-1");
      failLoad = true; click(button("Muat ulang"));
      await wait(() => host.querySelector('[role="alert"]')?.textContent.includes("Snapshot pencarian gagal"), "Gagal reload belum ditampilkan");
      assert.ok(search().disabled);
      assert.equal(choices().length, 0);
      assert.equal(selectedReport().dataset.searchDevice, "");
      assert.ok(button("CSV").disabled);
    });
    await check("pencarian OLT dan dropdown/form ODC/ODP tidak diubah", async () => {
      await mount("/olt");
      assert.ok(host.querySelector('input[placeholder^="Cari OLT"]'));
      assert.ok(!search());
      await mount("/mapping");
      assert.ok(!search());
      const picker = [...host.querySelectorAll("label")].find(label => label.textContent === "Pilih ODC");
      assert.equal(document.getElementById(picker.htmlFor)?.tagName, "SELECT");
      await mount("/odp", { nextRole: "admin" });
      click(button("Tambah ODP"));
      await wait(() => host.querySelector('[role="dialog"]'), "Form ODP belum tampil");
      const dialog = host.querySelector('[role="dialog"]');
      assert.ok(!dialog.querySelector('[role="combobox"]'));
      const parent = [...dialog.querySelectorAll("label")].find(label => label.textContent === "Induk ODC");
      assert.equal(document.getElementById(parent.htmlFor)?.tagName, "SELECT");
    });
    await check("StrictMode, peran dan seluruh pencarian tanpa write/error render", async () => {
      await mount("/laporan", { strict: true });
      await query("odp"); await pick("odp-99");
      assert.equal(selectedReport().dataset.searchDevice, "odp-99");
      assert.ok(calls.every(call => call.method === "GET"));
      assert.ok(!errors.some(error => /Each child|same key|uncontrolled|Cannot read|not a function|change in the order of Hooks|Objects are not valid|Maximum update/.test(error)), errors.join("\n"));
    });
    console.log(`\nPENCARIAN ODC/ODP UI: ${passed} pemeriksaan lulus.\n`);
  } finally {
    root?.unmount(); host?.remove(); globalThis.fetch = originalFetch; console.error = originalError;
    URL.createObjectURL = originalBlobUrl; URL.revokeObjectURL = originalRevoke;
  }
}
