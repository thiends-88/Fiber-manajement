// Autocomplete lintas menu: build production + Chromium + SQLite sintetis terisolasi.
// Tidak memakai Proxmox/demo persisten; tile memakai PNG fixture.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { chromium } from "playwright-core";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { snapshot, compare } from "../scripts/check-existing-update.mjs";
import { mapLiveFixture } from "./map-live-fixture.mjs";
import { isSatelliteTile, SATELLITE_FIXTURE_PNG } from "./satellite-tiles.mjs";

const ROOT = path.resolve(import.meta.dirname, ".."), tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fiber-browser-search-"));
const PORT = Number(process.env.UJI_SEARCH_BROWSER_PORT || 4936), BASE = `http://127.0.0.1:${PORT}`, DB = path.join(tmp, "only-synthetic.db");
const artifacts = process.env.SEARCH_BROWSER_ARTIFACTS || path.join(tmp, "artifacts");
fs.mkdirSync(artifacts, { recursive: true });
const accounts = {
  admin: { email: "owner@search-fixture.test", password: "SearchOwnerPrivate123!" },
  user: { email: "reader@search-fixture.test", password: "SearchReaderPrivate123!" },
};
const env = { ...process.env, NODE_ENV: "production", ARENA_DB_PATH: DB, ARENA_API_HOST: "127.0.0.1", ARENA_API_PORT: String(PORT), ARENA_PUBLIC_ORIGIN: BASE, ARENA_SECURE_COOKIES: "0" };
let app, browser, token, passed = 0, debugPage;
const errors = [], requests = [], external = [];
async function request(method, route, body, expected = method === "POST" ? 201 : 200) {
  const response = await fetch(BASE + route, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await response.json();
  assert.equal(response.status, expected, `${method} ${route}: ${JSON.stringify(data)}`);
  return data;
}
async function start() {
  let log = "";
  app = spawn(process.execPath, ["server.mjs"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error(log)), 15000);
    const append = data => { log += data; if (log.includes("siap di")) { clearTimeout(timer); resolve(); } };
    app.stdout.on("data", append); app.stderr.on("data", append);
    app.once("error", error => { clearTimeout(timer); reject(error); });
    app.once("exit", code => { clearTimeout(timer); reject(Error(`App ${code}: ${log}`)); });
  });
}
async function check(name, test) { await test(); passed++; console.log(`OK ${name}`); }
async function context(options = {}) {
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 1000 }, ...options });
  ctx.setDefaultTimeout(12000);
  ctx.on("page", page => {
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", req => { if (req.url().startsWith(BASE + "/api/")) requests.push({ method: req.method(), url: req.url() }); });
  });
  await ctx.route("**/*", route => {
    const url = new URL(route.request().url());
    if (isSatelliteTile(url.href)) return route.fulfill({ status: 200, contentType: "image/png", body: SATELLITE_FIXTURE_PNG });
    if (url.origin !== BASE && !["blob:", "data:"].includes(url.protocol)) { external.push(url.origin); return route.abort(); }
    return route.continue();
  });
  return ctx;
}
async function login(page, role = "user") {
  await page.goto(BASE + "/login");
  await page.getByLabel("Email", { exact: true }).fill(accounts[role].email);
  await page.getByLabel("Password", { exact: true }).fill(accounts[role].password);
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await page.waitForURL(BASE + "/");
}
const search = page => page.locator('input[role="combobox"]');
const option = (page, key) => page.locator(`[data-device-search-key="${key}"]`);
const panel = page => page.locator('[data-search-device]');
async function ready(page, route) {
  await page.goto(BASE + route);
  await search(page).waitFor();
  await page.waitForFunction(() => !document.querySelector('input[role="combobox"]')?.disabled);
  await page.waitForLoadState("networkidle");
}
async function query(page, value) {
  await search(page).fill(value);
  await page.locator(".device-search-menu").waitFor();
}
async function pick(page, key, touch = false) {
  if (touch) await option(page, key).tap(); else await option(page, key).click();
  await page.locator(".device-search-menu").waitFor({ state: "hidden" });
}
async function visibleTarget(locator) {
  await locator.waitFor();
  await locator.page().waitForFunction(selector => {
    const node = document.querySelector(selector), rect = node?.getBoundingClientRect();
    return node === document.activeElement && rect && rect.top >= 47 && rect.top < innerHeight - 30;
  }, await locator.evaluate(node => node.matches('[data-search-device]') ? '[data-search-device]' : '[data-device-editor] h2[data-device-id]'));
}
async function selectedInput(page, id) {
  await page.waitForFunction(id => document.querySelector('[data-device-editor] h2[data-device-id]')?.dataset.deviceId === String(id), id);
  await visibleTarget(page.locator('[data-device-editor] h2[data-device-id]'));
}
async function noOverflow(page) { assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "Halaman overflow horizontal"); }
async function readableOption(page, key) {
  const locator = option(page, key);
  await locator.scrollIntoViewIfNeeded();
  assert.ok(await locator.evaluate(node => {
    const rect = node.getBoundingClientRect(), x = rect.x + rect.width / 2, y = rect.y + Math.min(rect.height / 2, 28);
    return rect.width > 150 && y >= 48 && y < innerHeight && node.contains(document.elementFromPoint(x, y));
  }), "Saran tertutup elemen lain/di luar layar");
}
async function downloadBytes(page, action) {
  const [file] = await Promise.all([page.waitForEvent("download"), action()]);
  assert.equal(await file.failure(), null);
  return fs.readFileSync(await file.path());
}
async function pdfText(bytes) {
  const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true });
  const pdf = await task.promise;
  let result = "";
  try { for (let i = 1; i <= pdf.numPages; i++) result += (await (await pdf.getPage(i)).getTextContent()).items.map(item => item.str).join(" "); }
  finally { await task.destroy(); }
  return result;
}
try {
  assert.ok(fs.existsSync(path.join(ROOT, "dist/index.html")), "Jalankan npm run build lebih dahulu");
  const init = spawnSync(process.execPath, ["scripts/create-admin.mjs", accounts.admin.email], { cwd: ROOT, env, input: accounts.admin.password, encoding: "utf8" });
  assert.equal(init.status, 0, init.stderr);
  await start(); token = (await request("POST", "/api/login", accounts.admin, 200)).token;
  await request("POST", "/api/users", { ...accounts.user, full_name: "Pembaca Pencarian UJI", role: "user" });
  const data = await mapLiveFixture(request);
  const duplicateOdc = await request("POST", "/api/odcs", { name: data.R.name, olt_id: data.B.id, cable_type: "48_core_4_tube", location: "Kabinet nama sama tanpa jalur/GPS" });
  const duplicateOdp = await request("POST", "/api/odps", { name: data.Q1.name, odc_id: data.D.id, cable_type: "12_core_2_tube", location: "Nama sama pada OLT kedua tanpa GPS" });
  // Pakai splitter pada feeder sah yang sudah ada; satu port fisik bukan dua feeder.
  await request("PATCH", `/api/splitter-outputs/${data.directD.outputs[0].id}`, { target_type: "odp", target_id: duplicateOdp.id });
  const odcPorts = await request("GET", `/api/feeder-ports?odc_id=${data.D.id}`);
  const portB = odcPorts[0].port_id;
  for (let i = 0; i < 32; i++) await request("POST", "/api/odcs", { name: `Kabinet UJI ${i + 1}`, olt_id: data.A.id, cable_type: "figure8_6_core", location: "SINTETIS - bukan data lapangan" });
  for (let i = 0; i < 35; i++) await request("POST", "/api/odps", { name: `Tiang UJI ${i + 1}`, odc_id: data.R.id, cable_type: "figure8_6_core", location: "SINTETIS - bukan data lapangan" });
  const before = snapshot(DB);
  const executablePath = process.env.CHROMIUM_EXECUTABLE || ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"].find(file => fs.existsSync(file));
  assert.ok(executablePath, "Set CHROMIUM_EXECUTABLE; uji tidak mengunduh browser otomatis");
  const args = JSON.parse(process.env.CHROMIUM_ARGS || "[]").filter(arg => !["--disable-web-security", "--allow-running-insecure-content", "--disable-site-isolation-trials", "--single-process"].includes(arg) && !arg.startsWith("--disable-features=") && !arg.startsWith("--enable-features="));
  browser = await chromium.launch({ executablePath, headless: true, args });
  console.log(`\n=== PENCARIAN ODC / ODP LINTAS MENU - CHROMIUM ${browser.version()} / SQLITE SINTETIS ===`);
  const desktop = await context(), page = await desktop.newPage(); debugPage = page;
  await login(page);
  for (const [kind, original, duplicate] of [["odc", data.R, duplicateOdc], ["odp", data.Q1, duplicateOdp]]) {
    await check(`${kind.toUpperCase()}: kode jenis mencakup nama bebas, 20/halaman dan tanpa fetch`, async () => {
      await ready(page, `/${kind}`);
      const count = requests.length;
      await query(page, kind);
      assert.equal(await page.locator('[data-device-search-key]').count(), 20);
      const first = await page.locator('[data-device-search-key]').evaluateAll(nodes => nodes.map(node => node.dataset.deviceSearchKey));
      assert.ok(first.every(key => key.startsWith(kind)));
      await page.getByRole("button", { name: "Hasil pencarian berikutnya", exact: true }).click();
      const next = await page.locator('[data-device-search-key]').evaluateAll(nodes => nodes.map(node => node.dataset.deviceSearchKey));
      assert.ok(next.every(key => !first.includes(key)));
      await page.getByRole("button", { name: "Hasil pencarian sebelumnya", exact: true }).click();
      assert.deepEqual(await page.locator('[data-device-search-key]').evaluateAll(nodes => nodes.map(node => node.dataset.deviceSearchKey)), first);
      assert.equal(requests.length, count);
      await noOverflow(page);
    });
    await check(`${kind.toUpperCase()}: nama sama dipilih menurut ID, langsung ke input baca-saja`, async () => {
      await query(page, original.name);
      assert.equal(await page.locator('[data-device-search-key]').count(), 2);
      assert.match(await option(page, `${kind}-${duplicate.id}`).textContent(), /Rekaman ID/);
      await pick(page, `${kind}-${duplicate.id}`); await selectedInput(page, duplicate.id);
      assert.equal(new URL(page.url()).searchParams.get(kind), String(duplicate.id));
      assert.match(await page.locator('[data-device-editor]').textContent(), /Mode baca/);
      assert.equal(await page.getByRole("button", { name: `Tambah ${kind.toUpperCase()}`, exact: true }).count(), 0);
    });
    await check(`${kind.toUpperCase()}: Home/End/Enter memilih ID di halaman akhir tanpa klik baris`, async () => {
      await query(page, kind); await search(page).press("End");
      const activeId = await search(page).getAttribute("aria-activedescendant");
      const key = await page.locator(`[id="${activeId}"]`).getAttribute("data-device-search-key");
      await search(page).press("Enter"); await selectedInput(page, key.split("-")[1]);
      assert.equal(await page.getByRole("dialog").count(), 0);
      await page.screenshot({ path: path.join(artifacts, `${kind}-desktop.png`) });
    });
  }
  await check("Alur Core: exact ID tetap membedakan OLT dengan nama ODP sama", async () => {
    await ready(page, "/"); const count = requests.length;
    await query(page, data.Q1.name); await pick(page, `odp-${duplicateOdp.id}`); await visibleTarget(panel(page));
    assert.equal(await panel(page).getAttribute("data-search-device"), `odp-${duplicateOdp.id}`);
    assert.ok((await panel(page).textContent()).includes(data.B.name));
    assert.ok(!(await panel(page).textContent()).includes(data.A.name));
    assert.equal(requests.length, count);
  });
  await check("Alur Core: filter sumber menghormati ID jalur, bukan induk inventaris", async () => {
    await page.getByLabel("OLT sumber", { exact: true }).selectOption(String(data.A.id));
    await query(page, "odp");
    assert.equal(await option(page, `odp-${duplicateOdp.id}`).count(), 0);
    assert.ok(await option(page, `odp-${data.Q4.id}`).isVisible());
    await pick(page, `odp-${data.Q4.id}`); await visibleTarget(panel(page));
    assert.ok((await panel(page).textContent()).includes(data.A.name));
    assert.ok(!(await panel(page).textContent()).includes(data.B.name));
  });
  await check("Diagram: pilih hasil membuka rincian, pilih ulang membuka sorotan yang ditutup", async () => {
    await page.getByRole("button", { name: "Diagram", exact: true }).click();
    await query(page, "odp"); await pick(page, `odp-${data.Q4.id}`);
    await page.locator(`[data-diagram-device-key="odp-${data.Q4.id}"][aria-pressed="true"]`).waitFor();
    await page.getByText("Alur core sampai ke sini", { exact: true }).waitFor();
    assert.equal(await page.getByRole("link", { name: "Buka input ODP", exact: true }).getAttribute("href"), `/odp?odp=${data.Q4.id}`);
    await page.getByRole("button", { name: "Hapus sorotan", exact: true }).click();
    await query(page, "odp"); await pick(page, `odp-${data.Q4.id}`);
    await page.locator(`[data-diagram-device-key="odp-${data.Q4.id}"][aria-pressed="true"]`).waitFor();
  });
  await check("Laporan interface: ID tepat, semua jalur, CSV dan PDF konsisten", async () => {
    await ready(page, "/laporan"); const count = requests.length;
    await query(page, data.Q1.name); await pick(page, `odp-${duplicateOdp.id}`); await visibleTarget(panel(page));
    const groups = page.locator('[data-report-group]');
    assert.deepEqual(await groups.evaluateAll(nodes => nodes.map(node => node.dataset.reportGroup)), [`port-${portB}`]);
    assert.ok(await groups.evaluateAll(nodes => nodes.every(node => node.open)));
    const csv = (await downloadBytes(page, () => page.getByRole("button", { name: "CSV", exact: true }).click())).toString("utf8");
    assert.ok(csv.includes(data.B.name) && csv.includes(data.Q1.name) && !csv.includes(data.A.name));
    await page.getByRole("button", { name: "Lihat PDF", exact: true }).click();
    const dialog = page.getByRole("dialog"); await dialog.waitFor();
    await dialog.locator("canvas").first().waitFor({ timeout: 20000 });
    const pdf = await pdfText(await downloadBytes(page, () => dialog.getByRole("link", { name: "Unduh", exact: true }).click()));
    assert.ok(pdf.includes(data.B.name) && pdf.includes(`Rekaman ID ${duplicateOdp.id}`) && !pdf.includes(data.A.name));
    await page.keyboard.press("Escape"); await dialog.waitFor({ state: "hidden" });
    assert.equal(requests.length, count);
  });
  await check("Laporan Alur Core/Power ODP: exact ID dan filter ODC inventaris tidak tercampur", async () => {
    await page.getByRole("tab", { name: "Alur Core ODC", exact: true }).click();
    await query(page, data.Q1.name); await pick(page, `odp-${duplicateOdp.id}`);
    assert.deepEqual(await page.locator('[data-report-odp]').evaluateAll(nodes => nodes.map(node => node.dataset.reportOdp)), [String(duplicateOdp.id)]);
    await page.getByRole("tab", { name: "Power ODP", exact: true }).click();
    await query(page, data.Q1.name); await pick(page, `odp-${duplicateOdp.id}`);
    assert.deepEqual(await page.locator('[data-power-odp]').evaluateAll(nodes => nodes.map(node => node.dataset.powerOdp)), [String(duplicateOdp.id)]);
    await query(page, "odc"); await pick(page, `odc-${data.R.id}`);
    assert.ok((await panel(page).textContent()).includes("bukan bukti sumber fisik"));
    assert.equal(await page.locator(`[data-power-odp="${duplicateOdp.id}"]`).count(), 0);
  });
  for (const width of [390, 320]) {
    const mobile = await context({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
    const mobilePage = await mobile.newPage(); debugPage = mobilePage; await login(mobilePage);
    for (const [kind, record] of [["odc", data.R], ["odp", data.Q1]]) await check(`${kind.toUpperCase()}: HP ${width}px saran bisa disentuh, input terlihat, tanpa overflow`, async () => {
      await ready(mobilePage, `/${kind}`); await query(mobilePage, record.name);
      await readableOption(mobilePage, `${kind}-${record.id}`); await noOverflow(mobilePage);
      await mobilePage.screenshot({ path: path.join(artifacts, `${kind}-search-${width}.png`) });
      await pick(mobilePage, `${kind}-${record.id}`, true); await selectedInput(mobilePage, record.id); await noOverflow(mobilePage);
    });
    await check(`Alur Core/Diagram: HP ${width}px pilih ODP tanpa GPS membuka jalur yang tepat`, async () => {
      await ready(mobilePage, "/"); await query(mobilePage, "odp"); await readableOption(mobilePage, `odp-${data.Q4.id}`);
      await pick(mobilePage, `odp-${data.Q4.id}`, true); await visibleTarget(panel(mobilePage));
      assert.equal(await panel(mobilePage).getAttribute("data-search-device"), `odp-${data.Q4.id}`);
      await mobilePage.getByRole("button", { name: "Diagram", exact: true }).tap();
      await mobilePage.locator(`[data-diagram-device-key="odp-${data.Q4.id}"][aria-pressed="true"]`).waitFor(); await noOverflow(mobilePage);
    });
    await check(`Laporan: HP ${width}px saran tidak tertutup tabel dan hasil langsung terbuka`, async () => {
      await ready(mobilePage, "/laporan"); await query(mobilePage, data.Q1.name);
      await readableOption(mobilePage, `odp-${duplicateOdp.id}`); await noOverflow(mobilePage);
      await mobilePage.screenshot({ path: path.join(artifacts, `laporan-search-${width}.png`) });
      await pick(mobilePage, `odp-${duplicateOdp.id}`, true); await visibleTarget(panel(mobilePage));
      assert.equal(await panel(mobilePage).getAttribute("data-search-device"), `odp-${duplicateOdp.id}`);
      await noOverflow(mobilePage);
      await mobilePage.getByRole("tab", { name: "Power ODP", exact: true }).tap();
      await query(mobilePage, data.Q1.name); await pick(mobilePage, `odp-${duplicateOdp.id}`, true); await visibleTarget(panel(mobilePage));
      assert.equal(await mobilePage.locator('[data-power-odp]').count(), 1); await noOverflow(mobilePage);
    });
    await mobile.close();
  }
  debugPage = page;
  await check("OLT dan selector Mapping tetap native; hak tulis/ID/akun/data tidak berubah", async () => {
    await page.goto(BASE + "/olt"); await page.getByPlaceholder(/^Cari OLT/).waitFor(); assert.equal(await search(page).count(), 0);
    await page.goto(BASE + "/mapping"); await page.getByLabel("Pilih ODC", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("Pilih ODC", { exact: true }).evaluate(node => node.tagName), "SELECT");
    assert.equal(await search(page).count(), 0); compare(before, DB);
  });
  await check("tidak ada write pencarian, token URL, layanan luar atau exception JS", () => {
    assert.ok(requests.length > 30);
    assert.ok(requests.every(req => req.method === "GET" || (req.method === "POST" && new URL(req.url).pathname === "/api/login")));
    assert.ok(requests.every(req => ![...new URL(req.url).searchParams.keys()].some(key => key.toLowerCase() === "token")));
    assert.deepEqual(external, []); assert.deepEqual(errors, []);
  });
  console.log(`\nBROWSER PENCARIAN ODC/ODP: ${passed} pemeriksaan lulus; desktop/390/320px, keyboard/touch, CSV/PDF dan preservasi DB.\n`);
} catch (error) {
  if (debugPage && !debugPage.isClosed()) {
    await debugPage.screenshot({ path: path.join(artifacts, "search-failure.png"), fullPage: true }).catch(() => {});
    console.error("Halaman saat gagal:", debugPage.url(), "Exception:", errors);
  }
  throw error;
} finally {
  await browser?.close();
  if (app && app.exitCode == null && app.signalCode == null) { const done = once(app, "exit"); app.kill(); await done; }
  fs.rmSync(tmp, { recursive: true, force: true });
}
