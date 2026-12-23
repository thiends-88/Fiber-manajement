// Opt-in Chromium nyata: npm run build && CHROMIUM_EXECUTABLE=/path/chromium npm run test:map:browser
// DB baru terisolasi, bootstrap admin privat, build production, web security tetap aktif.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { chromium } from "playwright-core";
import { unzipSync, strFromU8 } from "fflate";
import { JSDOM } from "jsdom";
import { mapLiveFixture } from "./map-live-fixture.mjs";
import {
  SATELLITE_FIXTURE_PNG,
  isSatelliteTile,
  assertSatelliteRequest,
} from "./satellite-tiles.mjs";
const ROOT = path.resolve(import.meta.dirname, ".."),
  TMP = fs.mkdtempSync(path.join(os.tmpdir(), "fiber-map-browser-")),
  DB = path.join(TMP, "browser.db");
const PORT = Number(process.env.UJI_MAP_BROWSER_PORT || 4908),
  BASE = `http://127.0.0.1:${PORT}`;
const artifacts =
  process.env.MAP_BROWSER_ARTIFACTS || path.join(TMP, "artifacts");
fs.mkdirSync(artifacts, { recursive: true });
const email = "owner-map@browser.test",
  password = "PrivateBrowserMap123!",
  readerEmail = "reader-map@browser.test",
  readerPassword = "ReaderBrowserMap123!";
let app,
  browser,
  token,
  debugPage,
  releaseGate,
  passed = 0,
  tileRequests = 0,
  failSatelliteTiles = false,
  failAboveZoom = null;
const exceptions = [],
  requests = [],
  downloads = [],
  tileCalls = [],
  externalRequests = [];
process.once("exit", () => {
  if (app && app.exitCode == null && app.signalCode == null) app.kill();
});
async function check(name, fn) {
  await fn();
  passed++;
  console.log("OK   ", name);
}
async function start() {
  let log = "";
  app = spawn(process.execPath, ["server.mjs"], {
    cwd: ROOT,
    env: {
      ...process.env,
      NODE_ENV: "production",
      ARENA_DB_PATH: DB,
      ARENA_API_PORT: String(PORT),
      ARENA_API_HOST: "127.0.0.1",
      ARENA_PUBLIC_ORIGIN: BASE,
      ARENA_SECURE_COOKIES: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error(log)), 15000);
    const append = (d) => {
      log += d;
      if (log.includes("siap di")) {
        clearTimeout(timer);
        resolve();
      }
    };
    app.stdout.on("data", append);
    app.stderr.on("data", append);
    app.once("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    app.once("exit", (code) => {
      clearTimeout(timer);
      reject(Error(`Server ${code}: ${log}`));
    });
  });
}
async function stop() {
  if (app && app.exitCode == null && app.signalCode == null) {
    const done = once(app, "exit");
    app.kill();
    await done;
  }
  app = null;
}
async function request(
  method,
  route,
  body,
  status = method === "POST" ? 201 : 200,
) {
  const response = await fetch(BASE + route, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  assert.equal(
    response.status,
    status,
    `${method} ${route}: ${JSON.stringify(data)}`,
  );
  return data;
}
async function context(options = {}) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    acceptDownloads: true,
    ...options,
  });
  ctx.setDefaultTimeout(10000);
  ctx.on("page", (page) => {
    page.on("pageerror", (e) => exceptions.push(e.message));
    page.on("request", (req) => {
      if (req.url().startsWith(BASE + "/api/")) requests.push(req);
    });
    page.on("download", (file) => downloads.push(file));
  });
  await ctx.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (isSatelliteTile(url.href)) {
      tileRequests++;
      tileCalls.push(route.request());
      if (failSatelliteTiles) return route.abort("internetdisconnected");
      const z = Number(url.pathname.split("/").at(-3));
      if (failAboveZoom !== null && z > failAboveZoom)
        return route.fulfill({
          status: 404,
          body: "Tile tidak tersedia (fixture)",
        });
      return route.fulfill({
        status: 200,
        contentType: "image/png",
        headers: { "cache-control": "no-store" },
        body: SATELLITE_FIXTURE_PNG,
      });
    }
    if (
      url.hostname !== "127.0.0.1" &&
      !["blob:", "data:"].includes(url.protocol)
    ) {
      externalRequests.push(url.href);
      return route.abort();
    }
    return route.continue();
  });
  return ctx;
}
async function zoomMaximum(page) {
  const zoom = page.locator(".leaflet-control-zoom-in");
  for (let step = 0; step < 22; step++) {
    if ((await zoom.getAttribute("aria-disabled")) === "true") break;
    await zoom.click();
  }
  await page.waitForFunction(
    () =>
      document.querySelector(".network-map-canvas")?.dataset.mapZoom === "22",
  );
  assert.equal(await zoom.getAttribute("aria-disabled"), "true");
}
async function loginPage(page, who = email, secret = password) {
  await page.goto(BASE + "/login");
  await page.getByLabel("Email", { exact: true }).fill(who);
  await page.getByLabel("Password", { exact: true }).fill(secret);
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await page.waitForURL(BASE + "/");
  await page
    .getByRole("heading", { name: "Alur Core OLT → ODC → ODP", exact: true })
    .waitFor();
}
async function mapReady(page, points) {
  await page
    .locator(
      `.network-map-canvas[aria-busy="false"][data-marker-count="${points}"]`,
    )
    .waitFor({ timeout: 15000 });
}
async function toMap(page, points) {
  await page.goto(BASE + "/peta");
  await mapReady(page, points);
}
async function fullMap(page, points) {
  await page
    .getByRole("button", { name: "Tampilkan Semua Titik", exact: true })
    .click();
  await mapReady(page, points);
}
const deviceLabel = (page, kind, id) =>
  page.locator(`[data-map-device-name="${kind.toLowerCase()}-${id}"]`).locator("..");
async function labelAligned(page, kind, id) {
  await page.waitForFunction((key) => {
    const label = document.querySelector(`[data-map-device-name="${key}"]`)?.parentElement;
    if (!label) return false;
    const marker = document.querySelector(`.network-map-marker[aria-describedby="${label.id}"]`);
    if (!marker) return false;
    const l = label.getBoundingClientRect(),
      m = marker.getBoundingClientRect(),
      c = document.querySelector(".network-map-canvas").getBoundingClientRect();
    return l.left >= c.left - 1 && l.right <= c.right + 1 &&
      Math.abs(l.y + l.height / 2 - m.y - m.height / 2) < 2 &&
      (l.right <= m.left + 1 || l.left >= m.right - 1);
  }, `${kind}-${id}`);
}
async function selectList(page, kind, id) {
  const summary = page.getByText(/^Daftar titik valid \(\d+\)$/, {
    exact: true,
  });
  if ((await summary.locator("..").getAttribute("open")) === null)
    await summary.click();
  // Pilih nama baris untuk fokus/inspeksi sidebar. Tombol Detail ODP kini
  // sengaja membuka modal sambungan, sehingga bukan lagi shortcut seleksi.
  await page.locator(`[data-device-key="${kind.toLowerCase()}-${id}"]`).getByRole("button").first().click();
  await page
    .locator(`[data-selected-device="${kind.toLowerCase()}-${id}"]`)
    .waitFor();
}
const mapSearch = (page) => page.getByRole("combobox", { name: "Cari nama, lokasi, atau induk…", exact: true });
async function typeMapSearch(page, query) {
  await mapSearch(page).fill(query);
  await page.locator(".map-device-search .device-search-menu").waitFor();
}
async function chooseMapSearch(page, kind, id) {
  await page.locator(`[data-map-search-key="${kind}-${id}"]`).click();
  await page.locator(`[data-selected-device="${kind}-${id}"]`).waitFor();
  await page.locator(".map-device-search .device-search-menu").waitFor({ state: "hidden" });
}
const fullMapDialog = page => page.getByRole("dialog", { name: "Peta jaringan layar penuh", exact: true });
const fullMapSearch = page => fullMapDialog(page).getByRole("combobox", { name: "Cari ODC / ODP…", exact: true });
const fullMapOptions = page => fullMapDialog(page).locator(".device-search-options [role=option]");
async function openFullMap(page) {
  await page.getByRole("button", { name: "Peta layar penuh", exact: true }).click();
  await fullMapSearch(page).waitFor();
}
async function typeFullMapSearch(page, query) {
  await fullMapSearch(page).fill(query);
  await fullMapDialog(page).locator(".device-search-menu").waitFor();
}
async function chooseFullMapSearch(page, kind, id, touch = false) {
  const option = fullMapDialog(page).locator(`[data-map-search-key="${kind}-${id}"]`);
  if (touch) await option.tap(); else await option.click();
  await fullMapDialog(page).locator(".device-search-menu").waitFor({ state: "hidden" });
  await page.locator(`[data-selected-device="${kind}-${id}"]`).waitFor();
  assert.ok(await fullMapDialog(page).isVisible(), "Memilih hasil tidak boleh keluar layar penuh");
}
function parseKmz(bytes) {
  const files = unzipSync(bytes);
  assert.deepEqual(Object.keys(files).sort(), [
    "doc.kml",
    "icons/odc.png",
    "icons/odp.png",
    "icons/olt.png",
  ]);
  for (const kind of ["olt", "odc", "odp"])
    assert.deepEqual(
      [...files[`icons/${kind}.png`].subarray(0, 8)],
      [137, 80, 78, 71, 13, 10, 26, 10],
    );
  const raw = strFromU8(files["doc.kml"]),
    dom = new JSDOM(raw, { contentType: "text/xml" });
  return { files, raw, dom, doc: dom.window.document };
}
async function download(page, name, saveName) {
  const event = page.waitForEvent("download");
  await page.getByRole("button", { name }).click();
  const file = await event;
  assert.equal(await file.failure(), null);
  assert.match(file.suggestedFilename(), /\.kmz$/);
  const bytes = fs.readFileSync(await file.path());
  if (saveName) fs.writeFileSync(path.join(artifacts, saveName), bytes);
  return { ...parseKmz(bytes), filename: file.suggestedFilename() };
}
async function openGps(page, kind, id) {
  const control = page.getByRole("button", {
    name: `Atur koordinat ${kind} #${id}`,
    exact: true,
    includeHidden: true,
  });
  if (!(await control.isVisible())) {
    const summary = page.getByText(/^Daftar titik valid \(\d+\)$/, {
      exact: true,
    });
    if ((await summary.locator("..").getAttribute("open")) === null)
      await summary.click();
  }
  await control.click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  return dialog;
}
async function heldGps(page, dialog, route, failure = false) {
  let arrived;
  const seen = new Promise((resolve) => {
      arrived = resolve;
    }),
    gate = new Promise((resolve) => {
      releaseGate = resolve;
    });
  let count = 0;
  await page.route(BASE + route, async (intercepted) => {
    if (intercepted.request().method() !== "PATCH")
      return intercepted.continue();
    count++;
    arrived();
    await gate;
    if (failure)
      return intercepted.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "Simulasi GPS gagal" }),
      });
    return intercepted.continue();
  });
  await dialog.getByRole("button", { name: "Simpan GPS", exact: true }).click();
  await seen;
  assert.equal(await dialog.getAttribute("aria-busy"), "true");
  for (const control of await dialog
    .locator("input,select,textarea,button")
    .all())
    assert.ok(await control.isDisabled());
  await dialog.locator("form").evaluate((form) => {
    form.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
  });
  await page.keyboard.press("Escape");
  await page.mouse.click(2, 2);
  assert.ok(await dialog.isVisible());
  assert.equal(count, 1);
  const box = await dialog.boundingBox();
  assert.ok(
    await page.evaluate(
      ({ x, y }) =>
        !!document.elementFromPoint(x, y)?.closest(".modal-overlay"),
      { x: box.x + 20, y: box.y + 20 },
    ),
  );
  releaseGate();
  releaseGate = null;
  if (failure) {
    await page
      .getByRole("alert")
      .filter({ hasText: "Simulasi GPS gagal" })
      .waitFor();
    assert.ok(await dialog.isVisible());
    assert.ok(
      await dialog
        .getByRole("button", { name: "Tutup", exact: true })
        .isEnabled(),
    );
  } else await dialog.waitFor({ state: "hidden" });
  await page.unroute(BASE + route);
}
try {
  console.log(
    "\n=== BROWSER PETA / KMZ / GPS (production, fixture sementara) ===",
  );
  const bootstrap = spawnSync(
    process.execPath,
    ["scripts/create-admin.mjs", email],
    {
      cwd: ROOT,
      env: {
        ...process.env,
        ARENA_DB_PATH: DB,
        FIBEROPS_ADMIN_NAME: "Pemilik fixture browser peta",
      },
      input: password,
      encoding: "utf8",
    },
  );
  assert.equal(bootstrap.status, 0, bootstrap.stderr);
  await start();
  token = (await request("POST", "/api/login", { email, password }, 200)).token;
  await request("POST", "/api/users", {
    email: readerEmail,
    password: readerPassword,
    full_name: "Pembaca fixture",
    role: "user",
  });
  const f = await mapLiveFixture(request);
  await request("POST", "/api/cores", { source: "odc_to_odp", odp_id: f.Q2.id, core: 7, status: "used", destination: "PELANGGAN-UJI-DETAIL", notes: "Core power UJI detail peta" });
  await request("POST", "/api/cores", { source: "odc_to_odp", odp_id: f.Q2.id, core: 2, status: "reserved", notes: "Core masuk langsung UJI" });
  const executablePath =
    process.env.CHROMIUM_EXECUTABLE ||
    [
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
      "/usr/bin/google-chrome",
    ].find((file) => fs.existsSync(file));
  if (!executablePath)
    throw Error(
      "Set CHROMIUM_EXECUTABLE ke browser lokal; pengujian tidak mengunduh browser otomatis.",
    );
  const args = JSON.parse(process.env.CHROMIUM_ARGS || "[]").filter(
    (arg) =>
      ![
        "--disable-web-security",
        "--allow-running-insecure-content",
        "--disable-site-isolation-trials",
        "--single-process",
      ].includes(arg) &&
      !arg.startsWith("--disable-features=") &&
      !arg.startsWith("--enable-features="),
  );
  browser = await chromium.launch({ executablePath, headless: true, args });
  console.log(`Chromium ${browser.version()}; web security aktif.`);
  const desktop = await context(),
    page = await desktop.newPage();
  debugPage = page;
  await check(
    "/peta tanpa sesi dialihkan ke login dan snapshot tidak dibocorkan",
    async () => {
      await page.goto(BASE + "/peta");
      await page.waitForURL(BASE + "/login");
      assert.equal(await page.locator(".network-map-canvas").count(), 0);
    },
  );
  await loginPage(page);
  await check(
    "menu tunggal membuka seluruh GPS/satelit, tanpa menawarkan koneksi skematis",
    async () => {
      assert.equal(tileRequests, 0, "Tile tidak dimuat sebelum Peta dibuka");
      await page
        .getByRole("link", { name: "Peta Jaringan / KMZ", exact: true })
        .click();
      await mapReady(page, 11);
      await page.locator(".network-map-device-label").first().waitFor();
      assert.equal(requests.filter(r => r.url().includes("?odp_id=")).length, 0, "Label nama tidak memuat detail/core");
      await page
        .locator(".network-map-satellite-tile.leaflet-tile-loaded")
        .first()
        .waitFor();
      assert.ok(tileRequests > 0);
      assert.equal(
        await page
          .getByRole("checkbox", { name: /Tampilkan citra satelit Esri/ })
          .isChecked(),
        true,
      );
      assert.match(
        await page.locator("[data-map-summary]").innerText(),
        /11 titik valid · 3 belum ada koordinat · 0 segmen jalur/,
      );
      assert.equal(
        await page.getByRole("checkbox", { name: /Koneksi skematis/ }).count(),
        0,
      );
      assert.equal(
        await page
          .locator(".network-map-canvas")
          .getAttribute("data-connection-count"),
        "0",
      );
      assert.equal(
        await page
          .locator('.network-map-canvas svg path[stroke-dasharray="6 6"]')
          .count(),
        0,
      );
      assert.match(
        await page.locator(".leaflet-control-attribution").innerText(),
        /Esri.*Maxar.*Earthstar/,
      );
      assert.equal(
        await page
          .locator(".leaflet-control-attribution")
          .evaluate((credit) => {
            const panel = document.createElement("span");
            panel.style.backgroundColor = "var(--color-panel)";
            credit.append(panel);
            const expected = getComputedStyle(panel).backgroundColor;
            panel.remove();
            return getComputedStyle(credit).backgroundColor === expected;
          }),
        true,
        "Kredit citra mengikuti tema, bukan tertimpa CSS Leaflet lazy",
      );
    },
  );
  await check(
    "cluster menghitung semua perangkat, termasuk tiga ID berbeda berkoordinat sama",
    async () => {
      const total = await page
        .locator(".network-map-canvas")
        .evaluate(
          (el) =>
            [...el.querySelectorAll(".network-map-cluster")].reduce(
              (sum, node) => sum + parseInt(node.textContent, 10),
              0,
            ) + el.querySelectorAll(".network-map-marker").length,
        );
      assert.equal(total, 11);
      assert.ok(
        await page
          .locator(".network-map-cluster")
          .first()
          .evaluate((node) => {
            const outer = node.getBoundingClientRect(),
              label = node.firstElementChild.getBoundingClientRect();
            return (
              getComputedStyle(node).display === "grid" &&
              Math.abs(label.x + label.width / 2 - outer.x - outer.width / 2) <
                2
            );
          }),
      );
      await selectList(page, "OLT", f.A.id);
      for (const title of [
        `OLT · ${f.A.name}`,
        `ODC · ${f.R.name}`,
        `ODP · ${f.Q1.name}`,
      ])
        await page.getByTitle(title, { exact: true }).waitFor();
      assert.ok(await page.locator(".leaflet-popup-content").isVisible());
    },
  );
  await check("nama OLT/ODC/ODP terlihat tanpa hover/klik perangkat, satu label per simbol dan tanpa fetch tambahan", async () => {
    await page.locator(".leaflet-popup-close-button").click();
    await page.locator(".leaflet-popup").waitFor({ state: "detached" });
    await page.mouse.move(0, 0);
    const before = requests.length;
    for (const [kind, row] of [["olt", f.A], ["odc", f.R], ["odp", f.Q1]]) {
      const label = deviceLabel(page, kind, row.id);
      await label.waitFor();
      assert.equal(await label.innerText(), row.name);
      assert.match(await label.getAttribute("class"), new RegExp(`network-map-device-label-${kind}`));
      assert.equal(await label.evaluate(el => getComputedStyle(el).pointerEvents), "none");
      assert.equal(await label.evaluate(el => {
        const reference = document.createElement("span");
        reference.style.cssText = "color:var(--color-ink);background:var(--color-panel)";
        el.append(reference);
        const actual = getComputedStyle(el), expected = getComputedStyle(reference);
        const themed = actual.color === expected.color && actual.backgroundColor === expected.backgroundColor;
        reference.remove();
        return themed;
      }), true, "Nama simbol mengikuti tema, tidak tertimpa CSS Leaflet lazy");
      const box = await label.boundingBox(), marker = await page.getByTitle(`${kind.toUpperCase()} · ${row.name}`, { exact: true }).boundingBox();
      assert.ok(box.width > 60 && box.width <= 181);
      assert.ok(box.height <= 40, "Nama pendek harus mendatar, bukan satu karakter per baris");
      assert.ok(box.x + box.width <= marker.x + 1 || box.x >= marker.x + marker.width - 1, "Nama tidak menutup simbolnya sendiri");
    }
    await page.waitForFunction(() => document.querySelectorAll(".network-map-device-label").length === document.querySelectorAll(".network-map-marker").length);
    assert.equal(requests.length, before);
    assert.equal(requests.filter(r => r.url().includes("?odp_id=")).length, 0);
    await page.screenshot({ path: path.join(artifacts, "nama-perangkat-desktop.png"), fullPage: false });
    await page.locator(".leaflet-control-zoom-out").click();
    for (const [kind, row] of [["olt", f.A], ["odc", f.R], ["odp", f.Q1]]) {
      await page.getByTitle(`${kind.toUpperCase()} · ${row.name}`, { exact: true }).waitFor({ state: "hidden" });
      await deviceLabel(page, kind, row.id).waitFor({ state: "hidden" });
    }
    await page.waitForFunction(() => document.querySelectorAll(".network-map-device-label").length === document.querySelectorAll(".network-map-marker").length);
    assert.equal(requests.length, before);
  });
  await check(
    "popup dan detail menampilkan nama/alamat XSS sebagai teks, bukan markup",
    async () => {
      await selectList(page, "ODP", f.Q2.id);
      await page
        .locator(".leaflet-popup-content")
        .filter({ hasText: f.Q2.name })
        .waitFor();
      assert.equal(
        await page
          .locator(
            '.network-map-popup img[src="x"], .network-map-popup svg[onload], [data-selected-device] script, [data-selected-device] img[src="x"]',
          )
          .count(),
        0,
      );
      await page.locator(`[data-odp-popup="${f.Q2.id}"][aria-busy="false"]`).waitFor();
      const label = deviceLabel(page, "odp", f.Q2.id);
      await label.waitFor();
      assert.equal(await label.innerText(), f.Q2.name);
      assert.equal(await label.locator("img,script,svg,iframe").count(), 0);
      assert.equal(await page.evaluate(() => window.__mapXss), undefined);
      const popupText = await page
        .locator(".leaflet-popup-content")
        .filter({ hasText: f.Q2.name })
        .innerText();
      assert.ok(popupText.includes(f.Q2.name));
      assert.doesNotMatch(popupText, /(?:OLT|ODC|ODP) #\d+/);
      assert.equal(
        (
          await page.locator("[data-selected-device] p").first().innerText()
        ).trim(),
        "ODP",
      );
    },
  );
  await check(
    "peta layar penuh menutup navigasi; pusat/zoom/marker tetap, tanpa fetch ulang",
    async () => {
      const canvas = await page.locator(".network-map-canvas").elementHandle();
      const mapId = await canvas.evaluate((el) => el._leaflet_id);
      const marker = page.getByTitle(`ODP · ${f.Q2.name}`, { exact: true });
      await marker.waitFor();
      await page.locator(".leaflet-control-zoom-out").click();
      const rect = await page.locator(".network-map-canvas").boundingBox();
      await page.mouse.move(
        rect.x + rect.width * 0.75,
        rect.y + rect.height * 0.75,
      );
      await page.mouse.down();
      await page.mouse.move(
        rect.x + rect.width * 0.75 + 45,
        rect.y + rect.height * 0.75 + 25,
        { steps: 6 },
      );
      await page.mouse.up();
      // Leaflet menyelesaikan pan inertia setelah mouseup; ukur view yang stabil.
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          ),
      );
      await page.waitForFunction(
        () =>
          !document
            .querySelector(".leaflet-map-pane")
            ?.classList.contains("leaflet-pan-anim"),
      );
      const offset = () =>
        marker.evaluate((el) => {
          const m = document
              .querySelector(".network-map-canvas")
              .getBoundingClientRect(),
            r = el.getBoundingClientRect();
          return [
            r.x + r.width / 2 - m.x - m.width / 2,
            r.y + r.height / 2 - m.y - m.height / 2,
          ];
        });
      const before = await offset(),
        apiCount = requests.length;
      const waitForSameCenter = () =>
        page.waitForFunction(
          ({ title, before }) => {
            const point = [
              ...document.querySelectorAll(".leaflet-marker-icon"),
            ].find((el) => el.title === title);
            const canvas = document.querySelector(".network-map-canvas");
            if (!point || !canvas) return false;
            const r = point.getBoundingClientRect(),
              m = canvas.getBoundingClientRect();
            return (
              Math.abs(r.x + r.width / 2 - m.x - m.width / 2 - before[0]) < 2 &&
              Math.abs(r.y + r.height / 2 - m.y - m.height / 2 - before[1]) < 2
            );
          },
          { title: `ODP · ${f.Q2.name}`, before },
        );

      await page
        .getByRole("button", { name: "Peta layar penuh", exact: true })
        .click();
      const full = page.getByRole("dialog", {
        name: "Peta jaringan layar penuh",
        exact: true,
      });
      await full.waitFor();
      await page.waitForFunction(() => {
        const e = document.querySelector(".network-map-canvas"),
          shell = document.querySelector(".network-map-fullpage");
        return (
          e &&
          shell &&
          e.clientHeight > innerHeight * 0.8 &&
          shell.getBoundingClientRect().width === innerWidth
        );
      });
      const box = await full.boundingBox();
      assert.ok(
        Math.abs(box.x) < 1 &&
          Math.abs(box.y) < 1 &&
          Math.abs(box.width - 1440) < 1 &&
          Math.abs(box.height - 1000) < 1,
      );
      assert.equal(await full.getAttribute("aria-modal"), "true");
      assert.equal(
        await page.evaluate(() => document.body.style.overflow),
        "hidden",
      );
      assert.equal(
        await page.evaluate(
          () =>
            !!document
              .elementFromPoint(15, 15)
              ?.closest(".network-map-fullpage"),
        ),
        true,
      );
      assert.equal(
        await canvas.evaluate(
          (el) =>
            el === document.querySelector(".network-map-canvas") &&
            el._leaflet_id,
        ),
        mapId,
      );
      await waitForSameCenter();
      const after = await offset();
      assert.ok(
        Math.abs(after[0] - before[0]) < 2 &&
          Math.abs(after[1] - before[1]) < 2,
        `Pusat berubah ${before} => ${after}`,
      );
      assert.equal(requests.length, apiCount);
      await page.screenshot({
        path: path.join(artifacts, "peta-layar-penuh.png"),
        fullPage: false,
      });
      await page.keyboard.press("Escape");
      await full.waitFor({ state: "hidden" });
      await page.waitForFunction(
        () =>
          document.querySelector(".network-map-canvas")?.clientHeight <
          innerHeight * 0.8,
      );
      await waitForSameCenter();
      const restored = await offset();
      assert.ok(
        Math.abs(restored[0] - before[0]) < 2 &&
          Math.abs(restored[1] - before[1]) < 2,
      );
      assert.equal(await page.evaluate(() => document.body.style.overflow), "");
      assert.equal(
        await page
          .getByRole("button", { name: "Peta layar penuh", exact: true })
          .evaluate((el) => el === document.activeElement),
        true,
      );
      await canvas.dispose();
    },
  );
  await check(
    "klik ikon ODP langsung menampilkan nama, warna core dan interface — ODC tanpa modal/keluar fullscreen",
    async () => {
      const closePopup = page.locator(".leaflet-popup-close-button");
      if (await closePopup.count()) await closePopup.click();
      await page.getByRole("button", { name: "Peta layar penuh", exact: true }).click();
      const before = requests.length;
      await page.getByTitle(`ODP · ${f.Q2.name}`, { exact: true }).click();
      const popup = page.locator(`[data-odp-popup="${f.Q2.id}"][aria-busy="false"]`);
      await popup.waitFor();
      assert.match(await popup.innerText(), /1\/2\/1 — ODC-PETA-ROOT/);
      assert.ok(await popup.getByRole("img", { name: /Core 7 · Biru · Tube 2/ }).isVisible());
      assert.doesNotMatch(await popup.innerText(), /(?:OLT|ODC|ODP) #\d+|Core power UJI detail peta|<svg/);
      assert.equal(await popup.getByRole("button", { name: "Lihat detail", exact: true }).count(), 0);
      assert.equal(await page.getByRole("dialog", { name: "Detail sambungan ODP", exact: true }).count(), 0);
      assert.equal(await page.locator(".network-map-fullpage").count(), 1);
      assert.equal(requests.slice(before).filter(r => r.url().includes(`map-data?odp_id=${f.Q2.id}`)).length, 1);
      assert.ok(requests.slice(before).every(r => r.method() === "GET"));
      await page.screenshot({ path: path.join(artifacts, "popup-odp-desktop.png"), fullPage: false });
      await page.getByRole("button", { name: "Keluar layar penuh", exact: true }).click();
      assert.equal(await page.evaluate(() => document.body.style.overflow), "");
    },
  );
  await check("detail ODP: semua jalur dibedakan, mapping tak lengkap tidak dipalsukan, refresh hanya GET", async () => {
    await selectList(page, "ODP", f.Q2.id);
    const before = requests.length;
    await page.getByRole("button", { name: "Lihat detail sambungan ODP", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Detail sambungan ODP", exact: true });
    await dialog.locator(`[data-odp-connection-detail="${f.Q2.id}"]`).waitFor();
    for (const route of await dialog.locator("[data-odp-route]").all()) {
      if ((await route.getAttribute("open")) === null) await route.locator("summary").click();
    }
    assert.equal(await dialog.locator('[data-odp-route="mapped"]').count(), 1);
    assert.ok(await dialog.locator('[data-odp-route="partial"]').count() >= 1);
    assert.match(await dialog.innerText(), /GPON 1\/2\/1/);
    assert.match(await dialog.innerText(), /SPL-PETA-CASCADE/);
    assert.match(await dialog.innerText(), /Kabel langsung/);
    assert.match(await dialog.innerText(), /tidak ditebak|belum dipetakan/);
    assert.equal(await dialog.locator('img[src="x"],svg[onload],script').count(), 0);
    await dialog.getByRole("button", { name: "Muat ulang detail", exact: true }).click();
    await dialog.locator(`[data-odp-connection-detail="${f.Q2.id}"]`).waitFor();
    assert.ok(requests.slice(before).every(r => r.method() === "GET"));
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
  });
  await check(
    "filter induk adalah inventaris, pencarian kosong tidak menambah titik default",
    async () => {
      await page
        .getByLabel("OLT induk inventaris", { exact: true })
        .selectOption(String(f.B.id));
      await mapReady(page, 2);
      for (const [kind, id] of [["olt", f.A.id], ["odc", f.R.id], ["odp", f.Q2.id]])
        await deviceLabel(page, kind, id).waitFor({ state: "hidden" });
      assert.match(
        await page.locator("[data-map-summary]").innerText(),
        /2 titik valid/,
      );
      await page
        .getByRole("combobox", {
          name: "Cari nama, lokasi, atau induk…",
          exact: true,
        })
        .fill("tidak-ada-xyz");
      await mapReady(page, 0);
      await page.locator(".network-map-device-label").first().waitFor({ state: "hidden" });
      assert.equal(await page.locator(".network-map-device-label").count(), 0);
      assert.ok(
        await page
          .getByText(
            "Belum ada titik perangkat atau jalur impor pada tampilan ini.",
            {
              exact: true,
            },
          )
          .isVisible(),
      );
      assert.ok(
        await page
          .getByRole("button", {
            name: "Unduh KMZ Lengkap (11 titik)",
            exact: true,
          })
          .isEnabled(),
      );
      await fullMap(page, 11);
      assert.equal(
        await page
          .getByLabel("OLT induk inventaris", { exact: true })
          .inputValue(),
        "",
      );
    },
  );
  await check(
    "KMZ lengkap tetap 11 titik walau difilter; ikon lokal/WGS84 tanpa geometri hubungan",
    async () => {
      await page
        .getByLabel("Jenis perangkat", { exact: true })
        .selectOption("odp");
      await mapReady(page, 3);
      const kmz = await download(
        page,
        "Unduh KMZ Lengkap (11 titik)",
        "fixture-lengkap.kmz",
      );
      assert.match(kmz.filename, /peta-jaringan-lengkap-/);
      assert.equal(kmz.doc.querySelectorAll("Point").length, 11);
      assert.equal(kmz.doc.querySelectorAll("LineString").length, 0);
      for (const [kind, id] of [
        ["olt", f.A.id],
        ["odc", f.R.id],
        ["odp", f.Q1.id],
      ])
        assert.equal(
          kmz.doc.querySelector(`[id="point-${kind}-${id}"] Point coordinates`)
            .textContent,
          "100.64,-0.79,0",
        );
      assert.equal(
        kmz.doc.querySelectorAll(
          '[id^="connection-"], Style[id="connection"], Style[id="review"]',
        ).length,
        0,
      );
      assert.ok(
        !kmz.raw.includes(">schematic<") &&
          !kmz.raw.includes("Koneksi skematis"),
      );
      assert.ok(!kmz.raw.includes("192.0.2.45"));
      assert.ok(!kmz.raw.includes(email));
      assert.ok(!kmz.raw.includes("/api/"));
      assert.ok(kmz.raw.includes("bukan bukti sambungan port/core"));
      assert.equal(
        kmz.doc.querySelectorAll("NetworkLink, script, img").length,
        0,
      );
      kmz.dom.window.close();
    },
  );
  await check(
    "KMZ terfilter berisi tiga ODP tanpa garis hubungan downstream",
    async () => {
      const kmz = await download(
        page,
        "Unduh KMZ Terfilter (3 titik)",
        "fixture-terfilter.kmz",
      );
      assert.match(kmz.filename, /peta-jaringan-terfilter-/);
      assert.equal(kmz.doc.querySelectorAll("Point").length, 3);
      assert.equal(kmz.doc.querySelectorAll("LineString").length, 0);
      assert.ok(
        [...kmz.doc.querySelectorAll("Placemark[id^='point-']")].every((p) =>
          p.id.startsWith("point-odp-"),
        ),
      );
      kmz.dom.window.close();
    },
  );
  await check(
    "satelit mati menghentikan tile; KMZ tetap GPS tanpa citra atau skema",
    async () => {
      const toggle = page.getByRole("checkbox", {
        name: /Tampilkan citra satelit Esri/,
      });
      await page.waitForFunction(() =>
        [...document.querySelectorAll(".leaflet-tile img")].every(
          (image) => image.complete,
        ),
      );
      await toggle.uncheck();
      await page.waitForFunction(
        () => !document.querySelector(".leaflet-tile-pane img"),
      );
      const count = tileRequests;
      await page.locator(".leaflet-control-zoom-in").click();
      const kmz = await download(page, "Unduh KMZ Terfilter (3 titik)");
      assert.equal(kmz.doc.querySelectorAll("Point").length, 3);
      assert.equal(
        kmz.doc.querySelectorAll("LineString, GroundOverlay, NetworkLink")
          .length,
        0,
      );
      assert.ok(
        !kmz.raw.includes("arcgisonline.com") &&
          !kmz.raw.includes("openstreetmap.org"),
      );
      kmz.dom.window.close();
      assert.equal(tileRequests, count);
      await toggle.check();
      await fullMap(page, 11);
    },
  );
  await check(
    "ikon export gagal tidak menghasilkan KMZ rusak; kontrol pulih dan retry berhasil",
    async () => {
      await page.route("**/assets/olt-*.png", (route) =>
        route.fulfill({
          status: 200,
          contentType: "text/html",
          body: "<!doctype html>Fallback SPA",
        }),
      );
      const count = downloads.length;
      await page
        .getByRole("button", {
          name: "Unduh KMZ Lengkap (11 titik)",
          exact: true,
        })
        .click();
      await page
        .getByRole("alert")
        .filter({ hasText: /Ekspor KMZ gagal/ })
        .waitFor();
      assert.equal(downloads.length, count);
      assert.ok(
        await page
          .getByRole("button", {
            name: "Unduh KMZ Lengkap (11 titik)",
            exact: true,
          })
          .isEnabled(),
      );
      await page.unroute("**/assets/olt-*.png");
      const kmz = await download(page, "Unduh KMZ Lengkap (11 titik)");
      assert.equal(kmz.doc.querySelectorAll("Point").length, 11);
      kmz.dom.window.close();
    },
  );
  await check(
    "tile gagal setelah fallback terbatas tidak mematikan detail/KMZ; toggle memulihkan",
    async () => {
      const toggle = page.getByRole("checkbox", {
        name: /Tampilkan citra satelit Esri/,
      });
      await toggle.uncheck();
      await page.waitForFunction(
        () => !document.querySelector(".leaflet-tile-pane img"),
      );
      await page
        .locator(".leaflet-control-zoom-out")
        .click({ modifiers: ["Shift"] });
      failSatelliteTiles = true;
      const before = tileRequests;
      await toggle.check();
      await page
        .getByText(
          "Sebagian citra satelit gagal dimuat. Titik, jalur impor, detail, dan KMZ tetap tersedia.",
          { exact: true },
        )
        .waitFor();
      assert.ok(tileRequests > before);
      await mapReady(page, 11);
      await selectList(page, "ODC", f.C.id);
      const kmz = await download(page, "Unduh KMZ Lengkap (11 titik)");
      assert.equal(kmz.doc.querySelectorAll("Point").length, 11);
      assert.equal(kmz.doc.querySelectorAll("LineString").length, 0);
      kmz.dom.window.close();
      await toggle.uncheck();
      failSatelliteTiles = false;
      await toggle.check();
      await page
        .locator(".network-map-satellite-tile.leaflet-tile-loaded")
        .first()
        .waitFor();
      assert.equal(
        await page.getByText(/Sebagian citra satelit gagal dimuat/).count(),
        0,
      );
    },
  );
  await check(
    "zoom sampai 22 memakai citra <=19, skala lebih dekat dari 20m, dan layar penuh tetap stabil",
    async () => {
      const before = requests.filter((r) => r.method() !== "GET").length;
      await zoomMaximum(page);
      const scale = await page
        .locator(".leaflet-control-scale-line")
        .innerText();
      assert.match(scale, /^\d+(?:\.\d+)? m$/);
      assert.ok(parseFloat(scale) <= 10, scale);
      await page
        .getByText(
          "Citra diperbesar dari resolusi yang tersedia; zoom lebih dekat tidak menambah ketajaman atau akurasi GPS.",
          { exact: true },
        )
        .waitFor();
      await page
        .getByRole("button", { name: "Peta layar penuh", exact: true })
        .click();
      await page
        .getByRole("dialog", { name: "Peta jaringan layar penuh", exact: true })
        .waitFor();
      assert.equal(
        await page.locator(".network-map-canvas").getAttribute("data-map-zoom"),
        "22",
      );
      await page.keyboard.press("Escape");
      await page.locator(".network-map-fullpage").waitFor({ state: "hidden" });
      assert.equal(
        await page.locator(".network-map-canvas").getAttribute("data-map-zoom"),
        "22",
      );
      assert.equal(requests.filter((r) => r.method() !== "GET").length, before);
      await fullMap(page, 11);
    },
  );
  await check(
    "tile native 19/18 tidak tersedia: induk 17 dipotong benar tanpa menurunkan zoom atau GPS",
    async () => {
      const snapshot = await request("GET", "/api/map-data");
      failAboveZoom = 17;
      const ctx = await context(),
        fallback = await ctx.newPage();
      debugPage = fallback;
      await loginPage(fallback);
      await toMap(fallback, 11);
      await zoomMaximum(fallback);
      const loaded = fallback
        .locator(
          '.network-map-satellite-tile[data-satellite-requested-zoom="19"][data-satellite-source-zoom="17"].leaflet-tile-loaded',
        )
        .first();
      await loaded.waitFor();
      const image = loaded.locator("img");
      assert.match(
        await image.getAttribute("src"),
        /tile\/17\/\d+\/\d+\?blankTile=false$/,
      );
      assert.equal(await image.evaluate((el) => el.style.width), "1024px");
      assert.equal(
        await fallback
          .locator(".network-map-canvas")
          .getAttribute("data-map-zoom"),
        "22",
      );
      assert.equal(
        await fallback.getByText(/Sebagian citra satelit gagal dimuat/).count(),
        0,
      );
      const after = await request("GET", "/api/map-data");
      for (const key of [
        "olts",
        "odcs",
        "odps",
        "interfaceMappings",
        "links",
        "splitters",
      ])
        assert.deepEqual(after[key], snapshot[key]);
      await ctx.close();
      failAboveZoom = null;
      debugPage = page;
    },
  );
  await check(
    "GPS-only pending mengunci modal; setelah sukses perangkat missing masuk peta tanpa mengubah alamat/induk",
    async () => {
      const dialog = await openGps(page, "ODP", f.Q4.id);
      await dialog
        .getByLabel("Sumber koordinat peta", { exact: true })
        .selectOption("manual");
      await dialog
        .getByLabel("Latitude (lintang)", { exact: true })
        .fill("-0,84");
      await dialog
        .getByLabel("Longitude (bujur)", { exact: true })
        .fill("100,75");
      await heldGps(page, dialog, `/api/odps/${f.Q4.id}`);
      await mapReady(page, 12);
      const row = (await request("GET", "/api/odps")).find(
        (r) => r.id === f.Q4.id,
      );
      assert.equal(row.location, f.Q4.location);
      assert.equal(row.odc_id, f.Q4.odc_id);
      assert.equal(row.latitude, -0.84);
      assert.equal(row.longitude, 100.75);
      const write = requests.findLast(
        (r) =>
          r.method() === "PATCH" && r.url().endsWith(`/api/odps/${f.Q4.id}`),
      );
      assert.deepEqual(Object.keys(JSON.parse(write.postData())).sort(), [
        "coordinate_mode",
        "latitude",
        "longitude",
      ]);
    },
  );
  await check(
    "GPS save gagal membuka kembali kontrol, mempertahankan input, dan retry memperbarui snapshot",
    async () => {
      const dialog = await openGps(page, "ODP", f.Q4.id);
      await dialog
        .getByLabel("Latitude (lintang)", { exact: true })
        .fill("-0.841");
      await heldGps(page, dialog, `/api/odps/${f.Q4.id}`, true);
      assert.equal(
        await dialog
          .getByLabel("Latitude (lintang)", { exact: true })
          .inputValue(),
        "-0.841",
      );
      await dialog
        .getByRole("button", { name: "Simpan GPS", exact: true })
        .click();
      await dialog.waitFor({ state: "hidden" });
      await mapReady(page, 12);
      assert.equal(
        (await request("GET", "/api/odps")).find((r) => r.id === f.Q4.id)
          .latitude,
        -0.841,
      );
    },
  );
  await check(
    "clear GPS eksplisit tidak menghapus Lokasi dan tidak muncul lagi setelah reload/KMZ",
    async () => {
      await selectList(page, "ODP", f.Q1.id);
      await page
        .locator("[data-selected-device]")
        .getByRole("button", { name: "Atur GPS", exact: true })
        .click();
      const dialog = page.getByRole("dialog");
      await dialog
        .getByLabel("Sumber koordinat peta", { exact: true })
        .selectOption("none");
      await dialog
        .getByRole("button", { name: "Simpan GPS", exact: true })
        .click();
      await dialog.waitFor({ state: "hidden" });
      await mapReady(page, 11);
      await page.reload();
      await mapReady(page, 11);
      const row = (await request("GET", "/api/odps")).find(
        (r) => r.id === f.Q1.id,
      );
      assert.equal(row.coordinate_mode, "none");
      assert.equal(row.location, f.Q1.location);
      const kmz = await download(page, "Unduh KMZ Lengkap (11 titik)");
      assert.ok(!kmz.doc.querySelector(`[id="point-odp-${f.Q1.id}"]`));
      kmz.dom.window.close();
    },
  );
  await check(
    "form OLT C320 mempertahankan alamat lama sambil mengisi GPS terpisah",
    async () => {
      await page.goto(BASE + "/olt");
      await page.getByTitle(`Edit OLT ${f.B.name}`, { exact: true }).click();
      const dialog = page.getByRole("dialog");
      assert.equal(
        await dialog
          .getByLabel("Sumber koordinat peta", { exact: true })
          .inputValue(),
        "location",
      );
      await dialog
        .getByLabel("Sumber koordinat peta", { exact: true })
        .selectOption("manual");
      assert.equal(
        await dialog
          .getByLabel("Latitude (lintang)", { exact: true })
          .inputValue(),
        "-0.8",
      );
      await dialog
        .getByLabel("Latitude (lintang)", { exact: true })
        .fill("-0.801");
      await dialog
        .getByLabel("Longitude (bujur)", { exact: true })
        .fill("100.651");
      await dialog.getByRole("button", { name: "Simpan", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      const row = (await request("GET", "/api/olts")).find(
        (r) => r.id === f.B.id,
      );
      assert.equal(row.location, f.B.location);
      assert.equal(row.olt_type, "ZTE C320");
      assert.equal(row.latitude, -0.801);
    },
  );
  await check(
    "form ODC query edit memuat GPS dan tidak mengubah receiver/sambungan",
    async () => {
      const before = await request("GET", "/api/splitters");
      await page.goto(BASE + `/odc?odc=${f.C.id}&edit=1`);
      const dialog = page.getByRole("dialog", {
        name: "Edit ODC",
        exact: true,
      });
      await dialog.waitFor();
      assert.equal(
        await dialog
          .getByLabel("Latitude (lintang)", { exact: true })
          .inputValue(),
        "-0.81",
      );
      await dialog
        .getByLabel("Latitude (lintang)", { exact: true })
        .fill("-0.811");
      await dialog.getByRole("button", { name: "Simpan", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      assert.deepEqual(await request("GET", "/api/splitters"), before);
    },
  );
  await check(
    "tautan ODP memilih perangkat tepat, form GPS tetap mempertahankan splitter 1:8",
    async () => {
      await page.goto(BASE + `/odp?odp=${f.Q3.id}`);
      await page
        .getByRole("heading", {
          name: `Asal interface OLT — ${f.Q3.name}`,
          exact: true,
        })
        .waitFor();
      await page.getByTitle(`Edit ODP ${f.Q3.name}`, { exact: true }).click();
      const dialog = page.getByRole("dialog");
      assert.equal(
        await dialog
          .getByLabel("Latitude (lintang)", { exact: true })
          .inputValue(),
        "-0.84",
      );
      await dialog
        .getByLabel("Latitude (lintang)", { exact: true })
        .fill("-0.842");
      await dialog.getByRole("button", { name: "Simpan", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      const splitters = await request(
        "GET",
        `/api/splitters?odp_id=${f.Q3.id}`,
      );
      assert.equal(splitters[0].ratio, "1:8");
      assert.equal(splitters[0].outputs.length, 8);
    },
  );
  await check(
    "mode Lokasi pada form ODP dapat mengembalikan titik lama tanpa menulis ulang teks",
    async () => {
      await page.goto(BASE + `/odp?odp=${f.Q1.id}`);
      await page.getByTitle(`Edit ODP ${f.Q1.name}`, { exact: true }).click();
      const dialog = page.getByRole("dialog");
      assert.equal(
        await dialog
          .getByLabel("Sumber koordinat peta", { exact: true })
          .inputValue(),
        "none",
      );
      await dialog
        .getByLabel("Sumber koordinat peta", { exact: true })
        .selectOption("location");
      await dialog.getByRole("button", { name: "Simpan", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      await toMap(page, 12);
    },
  );
  await check(
    "snapshot gagal tidak meninggalkan ekspor stale; retry memulihkan peta",
    async () => {
      await page.route(BASE + "/api/map-data", (route) =>
        route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: "Snapshot peta fixture gagal" }),
        }),
      );
      await page
        .getByRole("button", { name: "Muat ulang peta", exact: true })
        .click();
      await page
        .getByRole("alert")
        .filter({ hasText: "Snapshot peta fixture gagal" })
        .waitFor();
      assert.equal(
        await page.getByRole("button", { name: /Unduh KMZ Lengkap/ }).count(),
        0,
      );
      assert.equal(await page.locator(".network-map-canvas").count(), 0);
      await page.unroute(BASE + "/api/map-data");
      await page
        .getByRole("button", { name: "Coba lagi", exact: true })
        .click();
      await mapReady(page, 12);
    },
  );
  await check(
    "mobile tidak overflow; drawer/modal berada di atas seluruh pane Leaflet",
    async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      await fullMap(page, 12);
      // Desktop -> ponsel mengubah margin sidebar dengan transisi 200ms.
      await page.waitForFunction(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      );
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      await page
        .getByRole("button", { name: "Buka menu", exact: true })
        .click();
      const nav = page.getByRole("link", {
        name: "Peta Jaringan / KMZ",
        exact: true,
      });
      const box = await nav.boundingBox();
      assert.ok(
        await page.evaluate(
          ({ x, y }) => !!document.elementFromPoint(x, y)?.closest("nav"),
          { x: box.x + box.width / 2, y: box.y + box.height / 2 },
        ),
      );
      await page
        .getByRole("button", { name: "Tutup menu", exact: true })
        .click();
      const dialog = await openGps(page, "ODC", f.N.id);
      assert.ok(await dialog.isVisible());
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      await dialog.getByRole("button", { name: "Tutup", exact: true }).click();
      await page.screenshot({
        path: path.join(artifacts, "peta-mobile.png"),
        fullPage: true,
      });
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.screenshot({
        path: path.join(artifacts, "peta-desktop.png"),
        fullPage: true,
      });
    },
  );
  await check(
    "kredit/layar penuh 320/390px muat viewport; keyboard tetap di peta dan bisa keluar",
    async () => {
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        await page.waitForFunction(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        );
        assert.equal(
          await page.locator(".network-map-shell").evaluate((shell) => {
            const c = shell
                .querySelector(".leaflet-control-attribution")
                .getBoundingClientRect(),
              t = shell
                .querySelector(".network-map-toolbar")
                .getBoundingClientRect(),
              m = shell.getBoundingClientRect();
            return (
              c.left >= m.left - 1 &&
              c.right <= m.right + 1 &&
              c.bottom <= m.bottom + 1 &&
              !(
                c.left < t.right &&
                c.right > t.left &&
                c.top < t.bottom &&
                c.bottom > t.top
              )
            );
          }),
          true,
          "Kredit tidak tertutup tombol pada mode biasa",
        );
        await page
          .getByRole("button", { name: "Peta layar penuh", exact: true })
          .click();
        const full = page.getByRole("dialog", {
          name: "Peta jaringan layar penuh",
          exact: true,
        });
        await full.waitFor();
        assert.match(
          await full.locator(".leaflet-control-attribution").innerText(),
          /Esri/,
        );
        assert.equal(
          await full.evaluate((shell) => {
            const c = shell
                .querySelector(".leaflet-control-attribution")
                .getBoundingClientRect(),
              t = shell
                .querySelector(".network-map-toolbar")
                .getBoundingClientRect();
            return (
              c.left >= -1 &&
              c.right <= innerWidth + 1 &&
              c.bottom <= innerHeight + 1 &&
              !(
                c.left < t.right &&
                c.right > t.left &&
                c.top < t.bottom &&
                c.bottom > t.top
              )
            );
          }),
          true,
        );

        await page.waitForFunction(
          () =>
            document.querySelector(".network-map-canvas")?.clientHeight >
            innerHeight * 0.8,
        );
        const box = await full.boundingBox();
        assert.ok(
          Math.abs(box.x) < 1 &&
            Math.abs(box.y) < 1 &&
            Math.abs(box.width - width) < 1 &&
            Math.abs(box.height - 844) < 1,
        );
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
          ),
          true,
        );
        await full
          .getByRole("button", { name: "Keluar layar penuh", exact: true })
          .focus();
        await page.keyboard.press("Shift+Tab");
        assert.equal(
          await page.evaluate(
            () => !!document.activeElement.closest(".network-map-fullpage"),
          ),
          true,
        );
        await page.screenshot({
          path: path.join(artifacts, `peta-layar-penuh-mobile-${width}.png`),
          fullPage: false,
        });
        await full
          .getByRole("button", { name: "Keluar layar penuh", exact: true })
          .click();
        await full.waitFor({ state: "hidden" });
        assert.equal(
          await page.evaluate(() => document.body.style.overflow),
          "",
        );
      }
      await page.setViewportSize({ width: 1440, height: 1000 });
    },
  );
  await check("nama simbol OLT/ODC/ODP tetap terbaca pada 390/320px dan di peta layar penuh", async () => {
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await toMap(page, 12);
      await selectList(page, "OLT", f.A.id);
      await page.locator(".leaflet-popup-close-button").click();
      await page.locator(".leaflet-popup").waitFor({ state: "detached" });
      await page.mouse.move(0, 0);
      for (const [kind, row] of [["olt", f.A], ["odc", f.R], ["odp", f.Q1]]) await deviceLabel(page, kind, row.id).waitFor();
      const before = requests.length;
      await page.getByRole("button", { name: "Peta layar penuh", exact: true }).click();
      for (const [kind, row] of [["olt", f.A], ["odc", f.R], ["odp", f.Q1]]) {
        const label = deviceLabel(page, kind, row.id);
        await labelAligned(page, kind, row.id);
        assert.equal(await label.innerText(), row.name);
        assert.equal(await label.evaluate(el => getComputedStyle(el).pointerEvents), "none");
        assert.ok(await label.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
        const box = await label.boundingBox();
        assert.ok(box.width <= Math.min(180, width * 0.44) + 1);
        assert.ok(box.x >= -1 && box.x + box.width <= width + 1, JSON.stringify(box));
      }
      assert.equal(requests.length, before);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.screenshot({ path: path.join(artifacts, `nama-perangkat-${width}.png`), fullPage: false });
      await page.getByRole("button", { name: "Keluar layar penuh", exact: true }).click();
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
  });
  await check("nama panjang aman tetap sejajar setelah pan/resize tanpa fetch data atau menutupi ikon", async () => {
    await toMap(page, 12);
    await zoomMaximum(page);
    await selectList(page, "ODP", f.Q2.id);
    await page.locator(`[data-odp-popup="${f.Q2.id}"][aria-busy="false"]`).waitFor();
    await page.locator(".leaflet-popup-close-button").click();
    await page.getByRole("button", { name: "Peta layar penuh", exact: true }).click();
    const before = requests.length;
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await labelAligned(page, "odp", f.Q2.id);
      const label = deviceLabel(page, "odp", f.Q2.id);
      assert.equal(await label.innerText(), f.Q2.name);
      assert.equal(await label.locator("img,script,svg,iframe").count(), 0);
      assert.ok(await label.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      assert.ok((await label.boundingBox()).height < 120);
      const icon = page.getByTitle(`ODP · ${f.Q2.name}`, { exact: true });
      const start = await icon.boundingBox();
      await page.locator(".network-map-canvas").focus();
      await page.keyboard.press("ArrowRight");
      await page.locator(".leaflet-pan-anim").waitFor({ state: "detached" });
      await page.waitForFunction(({ title, x }) => {
        const marker = [...document.querySelectorAll(".network-map-marker")].find(el => el.title === title);
        return marker && Math.abs(marker.getBoundingClientRect().x - (x - 80)) < 2;
      }, { title: `ODP · ${f.Q2.name}`, x: start.x });
      await labelAligned(page, "odp", f.Q2.id);
      await page.keyboard.press("ArrowLeft");
      await page.locator(".leaflet-pan-anim").waitFor({ state: "detached" });
      await page.waitForFunction(({ title, x }) => {
        const marker = [...document.querySelectorAll(".network-map-marker")].find(el => el.title === title);
        return marker && Math.abs(marker.getBoundingClientRect().x - x) < 2;
      }, { title: `ODP · ${f.Q2.name}`, x: start.x });
      await labelAligned(page, "odp", f.Q2.id);
      await page.screenshot({ path: path.join(artifacts, `nama-panjang-${width}.png`), fullPage: false });
    }
    assert.equal(requests.length, before);
    assert.equal(await page.evaluate(() => window.__mapXss), undefined);
    await page.getByRole("button", { name: "Keluar layar penuh", exact: true }).click();
    await page.setViewportSize({ width: 1440, height: 1000 });
  });
  await check("popup ODP sederhana muat pada 390/320px dan tetap di dalam peta layar penuh", async () => {
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await toMap(page, 12);
      await selectList(page, "ODP", f.Q2.id);
      await page.locator(`[data-odp-popup="${f.Q2.id}"][aria-busy="false"]`).waitFor();
      await page.locator(".leaflet-popup-close-button").click();
      await page.getByRole("button", { name: "Peta layar penuh", exact: true }).click();
      await page.getByTitle(`ODP · ${f.Q2.name}`, { exact: true }).click();
      const popup = page.locator(`[data-odp-popup="${f.Q2.id}"][aria-busy="false"]`);
      await popup.waitFor();
      assert.match(await popup.innerText(), /1\/2\/1 — ODC-PETA-ROOT/);
      assert.ok(await popup.getByRole("img", { name: /Core 7 · Biru · Tube 2/ }).isVisible());
      const box = await popup.boundingBox();
      assert.ok(box.x >= -1 && box.x + box.width <= width + 1, JSON.stringify(box));
      assert.ok(await popup.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      assert.equal(await page.getByRole("dialog", { name: "Detail sambungan ODP", exact: true }).count(), 0);
      await page.screenshot({ path: path.join(artifacts, `popup-odp-${width}.png`), fullPage: false });
      await page.getByRole("button", { name: "Keluar layar penuh", exact: true }).click();
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
  });
  await check("detail ODP 390/320px tetap di viewport, keyboard terkurung dan Escape kembali ke peta", async () => {
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await toMap(page, 12);
      await selectList(page, "ODP", f.Q2.id);
      await page.getByRole("button", { name: "Lihat detail sambungan ODP", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Detail sambungan ODP", exact: true });
      await dialog.locator(`[data-odp-connection-detail="${f.Q2.id}"]`).waitFor();
      const summary = dialog.locator('[aria-label="Ringkasan sambungan ODP"]');
      assert.match(await summary.innerText(), /GPON 1\/2\/1/);
      assert.match(await summary.innerText(), /Core 7 · Biru · Tube 2/);
      assert.equal(await dialog.locator('[data-odp-route][open]').first().getAttribute("data-odp-route"), "mapped");
      const box = await dialog.boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= width + 1);
      assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      const controls = dialog.locator('button,a[href]');
      await controls.last().focus(); await page.keyboard.press("Tab");
      assert.ok(await page.evaluate(() => !!document.activeElement.closest('[aria-label]') || !!document.activeElement.closest('[role="dialog"]')));
      assert.ok(await dialog.evaluate(el => el.contains(document.activeElement)));
      await page.screenshot({ path: path.join(artifacts, `detail-odp-${width}.png`), fullPage: false });
      await page.keyboard.press("Escape"); await dialog.waitFor({ state: "hidden" });
      assert.equal(await page.evaluate(() => document.body.style.overflow), "");
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
  });
  await check(
    "peran pembaca tidak melihat form GPS, tetap dapat KMZ; API menolak tulis",
    async () => {
      const ctx = await context(),
        reader = await ctx.newPage();
      debugPage = reader;
      await loginPage(reader, readerEmail, readerPassword);
      await reader.evaluate(() =>
        localStorage.setItem(
          "fiberops_arena_user",
          JSON.stringify({ id: 1, role: "admin" }),
        ),
      );
      await toMap(reader, 12);
      assert.equal(
        await reader
          .getByRole("button", { name: /Atur koordinat|Atur GPS/ })
          .count(),
        0,
      );
      assert.equal(
        await reader.getByRole("button", { name: "GPS", exact: true }).count(),
        0,
      );
      await selectList(reader, "ODP", f.Q2.id);
      await deviceLabel(reader, "odp", f.Q2.id).waitFor();
      assert.equal(await deviceLabel(reader, "odp", f.Q2.id).innerText(), f.Q2.name);
      const popup = reader.locator(`[data-odp-popup="${f.Q2.id}"][aria-busy="false"]`);
      await popup.waitFor();
      assert.match(await popup.innerText(), /1\/2\/1 — ODC-PETA-ROOT/);
      assert.ok(await popup.getByRole("img", { name: /Core 7 · Biru · Tube 2/ }).isVisible());
      await reader.getByRole("button", { name: "Lihat detail sambungan ODP", exact: true }).click();
      const detailDialog = reader.getByRole("dialog", { name: "Detail sambungan ODP", exact: true });
      await detailDialog.locator(`[data-odp-connection-detail="${f.Q2.id}"]`).waitFor();
      assert.match(await detailDialog.innerText(), /Core power UJI detail peta/);
      assert.equal(await detailDialog.locator("input,select,textarea,form").count(), 0);
      await detailDialog.getByRole("button", { name: "Tutup", exact: true }).click();
      await detailDialog.waitFor({ state: "hidden" });
      const status = await reader.evaluate(
        async (id) =>
          (
            await fetch(`/api/olts/${id}`, {
              method: "PATCH",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ latitude: 0, longitude: 0 }),
            })
          ).status,
        f.A.id,
      );
      assert.equal(status, 403);
      const kmz = await download(reader, "Unduh KMZ Lengkap (12 titik)");
      assert.equal(kmz.doc.querySelectorAll("Point").length, 12);
      kmz.dom.window.close();
      await reader
        .getByRole("button", { name: "Peta layar penuh", exact: true })
        .click();
      await reader
        .getByRole("dialog", { name: "Peta jaringan layar penuh", exact: true })
        .waitFor();
      await reader.goto(BASE + "/dashboard");
      await reader
        .getByRole("heading", { name: "Dashboard", exact: true })
        .waitFor();
      assert.equal(
        await reader.evaluate(() => document.body.style.overflow),
        "",
      );
      await ctx.close();
      debugPage = page;
    },
  );
  await check(
    "keluar sesi saat aset ekspor pending membatalkan unduhan terlambat",
    async () => {
      const ctx = await context(),
        reader = await ctx.newPage();
      debugPage = reader;
      await loginPage(reader, readerEmail, readerPassword);
      await toMap(reader, 12);
      let arrived, fulfilled;
      const seen = new Promise((resolve) => {
        arrived = resolve;
      });
      const finished = new Promise((resolve) => {
        fulfilled = resolve;
      });
      const gate = new Promise((resolve) => {
        releaseGate = resolve;
      });
      await reader.route("**/assets/olt-*.png", async (route) => {
        if (route.request().resourceType() !== "fetch") return route.continue();
        arrived();
        await gate;
        await route.fulfill({
          status: 200,
          contentType: "image/png",
          body: fs.readFileSync(path.join(ROOT, "src/assets/map/olt.png")),
        });
        fulfilled();
      });
      const before = downloads.length;
      await reader
        .getByRole("button", {
          name: "Unduh KMZ Lengkap (12 titik)",
          exact: true,
        })
        .click();
      await seen;
      await reader.getByRole("button", { name: /Keluar|Logout/ }).click();
      await reader.waitForURL(BASE + "/login");
      releaseGate();
      releaseGate = null;
      await finished;
      await reader.waitForLoadState("networkidle");
      await reader.unroute("**/assets/olt-*.png");
      assert.equal(downloads.length, before);
      await ctx.close();
      debugPage = page;
    },
  );
  await check(
    "semua koordinat kosong tidak membuat marker 0,0; ekspor dinonaktifkan",
    async () => {
      const ctx = await context(),
        empty = await ctx.newPage();
      debugPage = empty;
      await loginPage(empty);
      const snapshot = await request("GET", "/api/map-data");
      for (const kind of ["olts", "odcs", "odps"])
        for (const row of snapshot[kind])
          Object.assign(row, {
            coordinate_mode: "none",
            latitude: null,
            longitude: null,
          });
      await empty.route(BASE + "/api/map-data", (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(snapshot),
        }),
      );
      await toMap(empty, 0);
      assert.equal(
        await empty.locator(".network-map-marker,.network-map-cluster").count(),
        0,
      );
      assert.ok(
        await empty
          .getByRole("button", {
            name: "Unduh KMZ Lengkap (0 titik)",
            exact: true,
          })
          .isDisabled(),
      );
      await ctx.close();
      debugPage = page;
    },
  );
  await check(
    "kanvas/plugin gagal dimuat tidak mematikan daftar dan KMZ",
    async () => {
      const ctx = await context(),
        fallback = await ctx.newPage();
      debugPage = fallback;
      await fallback.route("**/assets/leaflet.markercluster-*.js", (route) =>
        route.abort("failed"),
      );
      await loginPage(fallback);
      await fallback.goto(BASE + "/peta");
      await fallback
        .getByRole("alert")
        .filter({ hasText: /Kanvas peta belum tersedia/ })
        .waitFor();
      const kmz = await download(fallback, "Unduh KMZ Lengkap (12 titik)");
      assert.equal(kmz.doc.querySelectorAll("Point").length, 12);
      kmz.dom.window.close();
      await ctx.close();
      debugPage = page;
    },
  );
  const searchCtx = await context(), searchPage = await searchCtx.newPage();
  debugPage = searchPage;
  await loginPage(searchPage);
  await toMap(searchPage, 12);
  await check("ketik odp: daftar lokal termasuk tanpa GPS dan nama markup aman, tidak fetch core sebelum memilih", async () => {
    const before = requests.length;
    await typeMapSearch(searchPage, "odp");
    assert.equal(await searchPage.locator(".map-device-search .device-search-options [role=option]").count(), 5);
    assert.ok((await searchPage.locator("[data-map-search-key]").evaluateAll(els => els.map(el => el.dataset.mapSearchKey))).every(key => key.startsWith("odp-")));
    const unsafe = searchPage.locator(`[data-map-search-key="odp-${f.Q2.id}"]`);
    assert.ok((await unsafe.innerText()).includes(f.Q2.name));
    assert.equal(await unsafe.locator("img,script,iframe,svg[onload]").count(), 0);
    assert.match(await searchPage.locator(`[data-map-search-key="odp-${f.Q5.id}"]`).innerText(), /Belum ada koordinat valid/);
    assert.equal(requests.length, before);
    await searchPage.screenshot({ path: path.join(artifacts, "pencarian-odp-desktop.png"), fullPage: false });
  });
  await check("pilih hasil ODP: peta zoom/fokus, popup core/interface/ODC dan sidebar langsung terbuka, tepat satu GET", async () => {
    const before = requests.length;
    await chooseMapSearch(searchPage, "odp", f.Q2.id);
    const popup = searchPage.locator(`[data-odp-popup="${f.Q2.id}"][aria-busy="false"]`);
    await popup.waitFor();
    assert.match(await popup.innerText(), /1\/2\/1 — ODC-PETA-ROOT/);
    assert.ok(await popup.getByRole("img", { name: /Core 7 · Biru · Tube 2/ }).isVisible());
    assert.equal(await mapSearch(searchPage).inputValue(), f.Q2.name);
    assert.ok(Number(await searchPage.locator(".network-map-canvas").getAttribute("data-map-zoom")) >= 18);
    await searchPage.waitForFunction(() => document.activeElement?.classList.contains("network-map-canvas"));
    const marker = await searchPage.locator(".network-map-selected").boundingBox();
    const canvas = await searchPage.locator(".network-map-canvas").boundingBox();
    assert.ok(marker.x >= canvas.x && marker.x + marker.width <= canvas.x + canvas.width);
    assert.ok(canvas.y < 150, "Pilihan menggulir langsung ke peta, bukan tetap di pencarian");
    assert.equal(await searchPage.getByRole("dialog", { name: "Detail sambungan ODP", exact: true }).count(), 0);
    assert.equal(requests.slice(before).filter(r => r.url().includes(`map-data?odp_id=${f.Q2.id}`)).length, 1);
    assert.ok(requests.slice(before).every(r => r.method() === "GET"));
    await searchPage.getByRole("button", { name: "Peta layar penuh", exact: true }).click();
    await popup.waitFor();
    assert.equal(requests.slice(before).filter(r => r.url().includes("?odp_id=")).length, 1);
    await searchPage.getByRole("button", { name: "Keluar layar penuh", exact: true }).click();
  });
  await check("pilihan OLT/ODC lewat keyboard dan titik kolokasi membuka identitas perangkat yang benar", async () => {
    await typeMapSearch(searchPage, "olt");
    await mapSearch(searchPage).press("Home");
    const activeId = await mapSearch(searchPage).getAttribute("aria-activedescendant");
    assert.ok(activeId);
    const chosenOlt = await searchPage.locator('[role="option"][aria-selected="true"]').getAttribute("data-map-search-key");
    await mapSearch(searchPage).press("Enter");
    await searchPage.locator(`[data-selected-device="${chosenOlt}"]`).waitFor();
    await searchPage.locator(".leaflet-popup-content").filter({ hasText: "OLT-PETA" }).waitFor();
    await typeMapSearch(searchPage, "odc");
    await chooseMapSearch(searchPage, "odc", f.R.id);
    await searchPage.getByTitle(`ODC · ${f.R.name}`, { exact: true }).waitFor();
    await searchPage.getByTitle(`ODP · ${f.Q1.name}`, { exact: true }).waitFor();
    await searchPage.locator(".leaflet-popup-content strong").filter({ hasText: f.R.name }).waitFor();
    assert.ok(Number(await searchPage.locator(".network-map-canvas").getAttribute("data-map-zoom")) >= 18);
    assert.equal(await searchPage.locator(".network-map-selected").getAttribute("title"), `ODC · ${f.R.name}`);
  });
  await check("pencarian tanpa GPS menutup popup lama, membuka detail tanpa titik palsu dan tanpa GET detail", async () => {
    await typeMapSearch(searchPage, "odp");
    const before = requests.length;
    await chooseMapSearch(searchPage, "odp", f.Q5.id);
    await searchPage.locator(".leaflet-popup").waitFor({ state: "detached" });
    assert.equal(await searchPage.locator(".network-map-marker,.network-map-cluster").count(), 0);
    await mapReady(searchPage, 0);
    const detail = searchPage.locator(`[data-selected-device="odp-${f.Q5.id}"]`);
    assert.ok(await detail.getByRole("button", { name: "Fokus titik", exact: true }).isDisabled());
    // Fokus dipasang pada RAF sesudah snapshot/daftar selesai dirender.
    await searchPage.waitForFunction(key => document.activeElement === document.querySelector(`[data-selected-device="${key}"]`), `odp-${f.Q5.id}`);
    assert.equal(requests.length, before);
  });
  await check("Escape/klik luar/hasil kosong dan filter induk tidak memilih perangkat lain", async () => {
    await typeMapSearch(searchPage, "odp");
    await mapSearch(searchPage).press("ArrowDown");
    await mapSearch(searchPage).press("Escape");
    assert.equal(await mapSearch(searchPage).getAttribute("aria-expanded"), "false");
    assert.equal(await mapSearch(searchPage).inputValue(), "odp");
    await mapSearch(searchPage).press("ArrowDown");
    await searchPage.getByRole("heading", { name: "Peta Jaringan / KMZ", exact: true }).click();
    assert.equal(await mapSearch(searchPage).getAttribute("aria-expanded"), "false");
    await searchPage.getByLabel("OLT induk inventaris", { exact: true }).selectOption(String(f.B.id));
    await typeMapSearch(searchPage, "odp");
    assert.equal(await searchPage.locator(".map-device-search .device-search-options [role=option]").count(), 1);
    assert.ok(await searchPage.locator(`[data-map-search-key="odp-${f.Q4.id}"]`).isVisible());
    await typeMapSearch(searchPage, "tidak-ada-xyz");
    await searchPage.getByText("Tidak ada perangkat yang cocok. Coba nama lain atau ubah filter.", { exact: true }).waitFor();
    await mapSearch(searchPage).press("Enter");
    assert.equal(await searchPage.locator("[data-selected-device]").count(), 0);
    await searchPage.getByRole("button", { name: "Bersihkan pencarian", exact: true }).click();
    assert.equal(await mapSearch(searchPage).inputValue(), "");
    assert.equal(await searchPage.locator(".map-device-search .device-search-options [role=option]").count(), 0);
    await fullMap(searchPage, 12);
  });
  await check("ganti pilihan saat GET popup lama pending tidak memasang detail/core ke ODP yang salah", async () => {
    let arrived;
    const seen = new Promise(resolve => { arrived = resolve; });
    const gate = new Promise(resolve => { releaseGate = resolve; });
    await searchPage.route(BASE + `/api/map-data?odp_id=${f.Q2.id}`, async route => {
      arrived();
      await gate;
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Respons ODP lama ditahan untuk tes" }) });
    });
    await typeMapSearch(searchPage, "odp");
    await chooseMapSearch(searchPage, "odp", f.Q2.id);
    await seen;
    await typeMapSearch(searchPage, "odp");
    await chooseMapSearch(searchPage, "odp", f.Q3.id);
    await searchPage.locator(`[data-odp-popup="${f.Q3.id}"][aria-busy="false"]`).waitFor();
    releaseGate(); releaseGate = null;
    await searchPage.waitForLoadState("networkidle");
    assert.equal(await searchPage.locator(`[data-odp-popup="${f.Q2.id}"]`).count(), 0);
    assert.equal(await searchPage.locator(`[data-selected-device="odp-${f.Q3.id}"]`).count(), 1);
    // Wrapper popup lama dapat masih ada selama fade-out Leaflet; periksa
    // konten aktif berdasarkan ID, bukan locator global yang dapat berisi dua wrapper.
    assert.doesNotMatch(await searchPage.locator(`[data-odp-popup="${f.Q3.id}"]`).innerText(), /Sambungan belum dapat dimuat|Respons ODP lama/);
    await searchPage.unroute(BASE + `/api/map-data?odp_id=${f.Q2.id}`);
  });
  await searchCtx.close(); debugPage = page;

  const fullCtx = await context(), fullPage = await fullCtx.newPage();
  debugPage = fullPage;
  await loginPage(fullPage, readerEmail, readerPassword);
  await toMap(fullPage, 12);
  const fullscreenStart = requests.length;
  const fullscreenCanvas = await fullPage.locator(".network-map-canvas").elementHandle();
  const fullscreenMapId = await fullscreenCanvas.evaluate(el => el._leaflet_id);
  await check("pencarian layar penuh terlihat dalam dialog, hanya ODC/ODP, query sinkron dan tanpa request per ketikan", async () => {
    await openFullMap(fullPage);
    const before = requests.length;
    await typeFullMapSearch(fullPage, "odp");
    assert.equal(await fullMapOptions(fullPage).count(), 5);
    assert.ok((await fullMapOptions(fullPage).evaluateAll(els => els.map(el => el.dataset.mapSearchKey))).every(key => key.startsWith("odp-")));
    assert.equal(await mapSearch(fullPage).inputValue(), "odp");
    assert.notEqual(await mapSearch(fullPage).getAttribute("id"), await fullMapSearch(fullPage).getAttribute("id"));
    const unsafe = fullMapDialog(fullPage).locator(`[data-map-search-key="odp-${f.Q2.id}"]`);
    assert.ok((await unsafe.innerText()).includes(f.Q2.name));
    assert.equal(await unsafe.locator("img,script,iframe,svg[onload]").count(), 0);
    await typeFullMapSearch(fullPage, "olt");
    assert.equal(await fullMapOptions(fullPage).count(), 0);
    await fullMapDialog(fullPage).getByText("Tidak ada ODC/ODP yang cocok. Coba kata lain atau reset filter peta.", { exact: true }).waitFor();
    assert.equal(requests.length, before);
    assert.equal(await fullscreenCanvas.evaluate(el => el === document.querySelector(".network-map-canvas") && el._leaflet_id), fullscreenMapId);
    await typeFullMapSearch(fullPage, "odp");
    await fullPage.screenshot({ path: path.join(artifacts, "pencarian-layar-penuh-desktop.png"), fullPage: false });
  });
  await check("pilih ODP dari pencarian layar penuh langsung zoom/popup core/interface/ODC tanpa keluar atau klik ikon kedua", async () => {
    const before = requests.length;
    await chooseFullMapSearch(fullPage, "odp", f.Q2.id);
    const popup = fullMapDialog(fullPage).locator(`[data-odp-popup="${f.Q2.id}"][aria-busy="false"]`);
    await popup.waitFor();
    assert.match(await popup.innerText(), /1\/2\/1 — ODC-PETA-ROOT/);
    assert.ok(await popup.getByRole("img", { name: /Core 7 · Biru · Tube 2/ }).isVisible());
    assert.equal(await fullMapSearch(fullPage).inputValue(), f.Q2.name);
    assert.ok(Number(await fullPage.locator(".network-map-canvas").getAttribute("data-map-zoom")) >= 18);
    await fullPage.waitForFunction(() => document.activeElement?.classList.contains("network-map-canvas"));
    assert.equal(await fullPage.getByRole("dialog", { name: "Detail sambungan ODP", exact: true }).count(), 0);
    assert.equal(requests.slice(before).filter(r => r.url().includes(`map-data?odp_id=${f.Q2.id}`)).length, 1);
    assert.ok(requests.slice(before).every(r => r.method() === "GET"));
    assert.equal(await fullscreenCanvas.evaluate(el => el._leaflet_id), fullscreenMapId);
    await fullPage.screenshot({ path: path.join(artifacts, "pilihan-layar-penuh-desktop.png"), fullPage: false });
  });
  await check("ODC kolokasi dipilih tepat lewat keyboard, popup dan fokus tetap dalam peta layar penuh", async () => {
    await typeFullMapSearch(fullPage, f.R.name);
    const before = requests.length;
    await fullMapSearch(fullPage).press("Home");
    assert.equal(await fullMapDialog(fullPage).locator('[role="option"][aria-selected="true"]').getAttribute("data-map-search-key"), `odc-${f.R.id}`);
    await fullMapSearch(fullPage).press("Enter");
    await fullMapDialog(fullPage).locator(".leaflet-popup-content strong").filter({ hasText: f.R.name }).waitFor();
    assert.equal(await fullMapDialog(fullPage).locator(".network-map-selected").getAttribute("title"), `ODC · ${f.R.name}`);
    await fullPage.waitForFunction(() => document.activeElement?.classList.contains("network-map-canvas"));
    assert.equal(requests.length, before);
    assert.equal(await fullPage.locator('[data-map-fullpage="true"]').count(), 1);
  });
  await check("GPS kosong pada pencarian layar penuh menampilkan pesan/fokus di dalam dialog, tanpa popup lama atau titik palsu", async () => {
    await typeFullMapSearch(fullPage, "odp"); const before = requests.length;
    await chooseFullMapSearch(fullPage, "odp", f.Q5.id);
    const notice = fullMapDialog(fullPage).locator(`[data-fullpage-missing="odp-${f.Q5.id}"]`);
    await notice.waitFor();
    assert.match(await notice.innerText(), /Belum ada koordinat valid.*Titik tidak dibuat/);
    await fullPage.waitForFunction(key => document.activeElement === document.querySelector(`[data-fullpage-missing="${key}"]`), `odp-${f.Q5.id}`);
    await fullPage.locator(".leaflet-popup").waitFor({ state: "detached" });
    assert.equal(await fullPage.locator(".network-map-marker,.network-map-cluster").count(), 0);
    assert.equal(requests.length, before);
    await fullPage.screenshot({ path: path.join(artifacts, "gps-kosong-layar-penuh.png"), fullPage: false });
  });
  await check("Escape menutup saran layar penuh terlebih dahulu; Escape kedua mengembalikan mode biasa, query dan scroll", async () => {
    await typeFullMapSearch(fullPage, "odp");
    await fullMapSearch(fullPage).press("ArrowDown");
    await fullMapSearch(fullPage).press("Escape");
    assert.ok(await fullMapDialog(fullPage).isVisible());
    assert.equal(await fullMapSearch(fullPage).getAttribute("aria-expanded"), "false");
    await fullMapSearch(fullPage).press("Escape");
    await fullMapDialog(fullPage).waitFor({ state: "hidden" });
    assert.equal(await mapSearch(fullPage).inputValue(), "odp");
    assert.equal(await fullPage.evaluate(() => document.body.style.overflow), "");
    assert.ok(await fullPage.getByRole("button", { name: "Peta layar penuh", exact: true }).evaluate(el => el === document.activeElement));
    assert.equal(await fullscreenCanvas.evaluate(el => el._leaflet_id), fullscreenMapId);
  });
  await check("filter induk/jenis dipatuhi di layar penuh; clear/reset dan hasil kosong tidak memilih OLT/perangkat lain", async () => {
    await fullPage.getByLabel("OLT induk inventaris", { exact: true }).selectOption(String(f.B.id));
    await openFullMap(fullPage); await typeFullMapSearch(fullPage, "odp");
    assert.equal(await fullMapOptions(fullPage).count(), 1);
    assert.equal(await fullMapOptions(fullPage).first().getAttribute("data-map-search-key"), `odp-${f.Q4.id}`);
    await fullMapDialog(fullPage).getByRole("button", { name: "Keluar layar penuh", exact: true }).click();
    await fullPage.getByLabel("Jenis perangkat", { exact: true }).selectOption("olt");
    await openFullMap(fullPage); await typeFullMapSearch(fullPage, "odp");
    assert.equal(await fullMapOptions(fullPage).count(), 0);
    await fullMapSearch(fullPage).press("Enter");
    assert.equal(await fullPage.locator("[data-selected-device]").count(), 0);
    await fullMapDialog(fullPage).getByRole("button", { name: "Bersihkan pencarian", exact: true }).click();
    assert.equal(await fullMapSearch(fullPage).inputValue(), "");
    assert.ok(await fullMapDialog(fullPage).isVisible());
    await fullMapDialog(fullPage).getByRole("button", { name: "Reset filter peta", exact: true }).click();
    await mapReady(fullPage, 12);
    await typeFullMapSearch(fullPage, "odc");
    assert.equal(await fullMapOptions(fullPage).count(), 6);
    await fullMapSearch(fullPage).press("Tab");
    assert.equal(await fullMapSearch(fullPage).getAttribute("aria-expanded"), "false");
    assert.ok(await fullPage.evaluate(() => !!document.activeElement.closest('.network-map-fullpage')));
    assert.ok(requests.slice(fullscreenStart).every(r => r.method() === "GET"));
    assert.equal(await fullMapDialog(fullPage).getByRole("button", { name: /Atur koordinat|Impor jalur|Simpan/ }).count(), 0);
  });
  await fullscreenCanvas.dispose();
  await fullCtx.close(); debugPage = page;

  const manyCtx = await context(), many = await manyCtx.newPage();
  debugPage = many;
  await loginPage(many);
  const inventoryBeforeSearch = await request("GET", "/api/map-data");
  const searchSnapshot = structuredClone(inventoryBeforeSearch);
  for (let i = 1; i <= 203; i++) searchSnapshot.odps.push({
    ...searchSnapshot.odps.find(row => row.id === f.Q1.id), id: 5000 + i,
    name: `ODP-PENCARIAN-${String(i).padStart(3, "0")}`,
    coordinate_mode: "manual", latitude: -0.9 + i * 0.0001, longitude: 100.8,
  });
  for (const [id, parent] of [[6001, f.R.id], [6002, f.C.id]]) searchSnapshot.odps.push({
    ...searchSnapshot.odps.find(row => row.id === f.Q1.id), id, odc_id: parent,
    name: "ODP-NAMA-SAMA", coordinate_mode: "manual", latitude: -0.99, longitude: 100.8,
  });
  await many.route(BASE + "/api/map-data*", route => {
    const selected = new URL(route.request().url()).searchParams.get("odp_id");
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      ...searchSnapshot,
      ...(selected ? { odpDetail: { odpId: Number(selected), readAt: new Date().toISOString(), cores: [] } } : {}),
    }) });
  });
  await toMap(many, 217);
  await check("203 hasil dibatasi 20 opsi; halaman dan End/Enter mencapai perangkat terakhir tanpa fetch per ketikan", async () => {
    const before = requests.length;
    await typeMapSearch(many, "odp pencarian");
    assert.equal(await many.locator(".map-device-search .device-search-options [role=option]").count(), 20);
    assert.equal(await many.locator(".map-device-search .device-search-options [role=option]").first().getAttribute("aria-setsize"), "203");
    await many.getByRole("button", { name: "Hasil pencarian berikutnya", exact: true }).click();
    await many.locator('[data-map-search-key="odp-5021"]').waitFor();
    await mapSearch(many).press("End");
    assert.equal(await many.locator(".map-device-search .device-search-options [role=option]").count(), 3);
    assert.equal(await many.locator('[role="option"][aria-selected="true"]').getAttribute("data-map-search-key"), "odp-5203");
    assert.equal(requests.length, before);
    await mapSearch(many).press("Enter");
    await many.locator('[data-selected-device="odp-5203"]').waitFor();
    await many.locator('[data-odp-popup="5203"][aria-busy="false"]').waitFor();
    assert.equal(await mapSearch(many).inputValue(), "ODP-PENCARIAN-203");
    assert.equal(requests.slice(before).filter(r => r.url().includes("?odp_id=")).length, 1);
  });
  await check("nama duplikat pada induk berbeda tetap terpisah, pilihan kedua memakai ID tepat", async () => {
    await typeMapSearch(many, "odp nama sama");
    assert.equal(await many.locator(".map-device-search .device-search-options [role=option]").count(), 2);
    assert.match(await many.locator('[data-map-search-key="odp-6002"]').innerText(), /ODC-PETA-ANAK.*Rekaman ID 6002/);
    await chooseMapSearch(many, "odp", 6002);
    await many.locator('[data-odp-popup="6002"][aria-busy="false"]').waitFor();
    assert.equal(await many.locator('[data-selected-device="odp-6002"]').count(), 1);
    assert.equal(await many.locator('[data-odp-popup="6001"]').count(), 0);
    assert.deepEqual(await request("GET", "/api/map-data"), inventoryBeforeSearch);
  });
  await check("pencarian layar penuh 203 hasil/duplikat tetap 20 per halaman dan tepat ID tanpa remount", async () => {
    const canvasId = await many.locator(".network-map-canvas").evaluate(el => el._leaflet_id);
    await openFullMap(many);
    const before = requests.length;
    await typeFullMapSearch(many, "odp pencarian");
    assert.equal(await fullMapOptions(many).count(), 20);
    assert.equal(await fullMapOptions(many).first().getAttribute("aria-setsize"), "203");
    await fullMapDialog(many).getByRole("button", { name: "Hasil pencarian berikutnya", exact: true }).click();
    await fullMapDialog(many).locator('[data-map-search-key="odp-5021"]').waitFor();
    // Escape berlaku juga saat fokus berada pada tombol di dalam combobox.
    await fullMapDialog(many).getByRole("button", { name: "Hasil pencarian berikutnya", exact: true }).focus();
    await many.keyboard.press("Escape");
    assert.ok(await fullMapDialog(many).isVisible());
    assert.equal(await fullMapSearch(many).getAttribute("aria-expanded"), "false");
    await fullMapSearch(many).focus();
    await fullMapSearch(many).press("End");
    assert.equal(await fullMapOptions(many).count(), 3);
    assert.equal(requests.length, before);
    await fullMapSearch(many).press("Enter");
    await fullMapDialog(many).locator('[data-odp-popup="5203"][aria-busy="false"]').waitFor();
    assert.equal(await fullMapSearch(many).inputValue(), "ODP-PENCARIAN-203");
    assert.equal(await many.locator(".network-map-canvas").evaluate(el => el._leaflet_id), canvasId);
    await typeFullMapSearch(many, "odp nama sama");
    assert.equal(await fullMapOptions(many).count(), 2);
    assert.match(await fullMapDialog(many).locator('[data-map-search-key="odp-6002"]').innerText(), /ODC-PETA-ANAK.*Rekaman ID 6002/);
    await chooseFullMapSearch(many, "odp", 6002);
    await fullMapDialog(many).locator('[data-odp-popup="6002"][aria-busy="false"]').waitFor();
    assert.equal(await many.locator('[data-odp-popup="6001"]').count(), 0);
    assert.deepEqual(await request("GET", "/api/map-data"), inventoryBeforeSearch);
  });
  await manyCtx.close(); debugPage = page;

  await check("pencarian sentuh 390/320px muat viewport dan langsung menuju popup ODP tanpa klik ikon kedua", async () => {
    for (const width of [390, 320]) {
      const ctx = await context({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true });
      const mobile = await ctx.newPage(); debugPage = mobile;
      await loginPage(mobile);
      await toMap(mobile, 12);
      await typeMapSearch(mobile, "odp");
      const options = mobile.getByRole("listbox", { name: "Hasil pencarian perangkat", exact: true });
      const box = await options.boundingBox();
      assert.ok(box.x >= -1 && box.x + box.width <= width + 1);
      await mobile.waitForFunction(() => {
        const menu = document.querySelector(".map-device-search .device-search-menu")?.getBoundingClientRect();
        return menu && menu.top >= 48 && menu.bottom <= innerHeight;
      });
      assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await mobile.screenshot({ path: path.join(artifacts, `pencarian-odp-${width}.png`), fullPage: false });
      const before = requests.length;
      await mobile.locator(`[data-map-search-key="odp-${f.Q1.id}"]`).tap();
      const popup = mobile.locator(`[data-odp-popup="${f.Q1.id}"][aria-busy="false"]`);
      await popup.waitFor();
      assert.ok((await popup.innerText()).includes(f.Q1.name));
      await mobile.waitForFunction(() => document.activeElement?.classList.contains("network-map-canvas"));
      const popupBox = await popup.boundingBox();
      assert.ok(popupBox.x >= -1 && popupBox.x + popupBox.width <= width + 1);
      const canvas = await mobile.locator(".network-map-canvas").boundingBox();
      assert.ok(canvas.y < 150);
      assert.equal(requests.slice(before).filter(r => r.url().includes("?odp_id=")).length, 1);
      await mobile.screenshot({ path: path.join(artifacts, `pencarian-dipilih-${width}.png`), fullPage: false });
      await ctx.close();
    }
    debugPage = page;
  });
  await check("pencarian layar penuh sentuh 390/320px dan tinggi pendek: daftar di atas Leaflet, popup/no GPS tetap di dialog", async () => {
    for (const width of [390, 320]) {
      const ctx = await context({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true });
      const mobile = await ctx.newPage(); debugPage = mobile;
      await loginPage(mobile, readerEmail, readerPassword); await toMap(mobile, 12);
      const mapId = await mobile.locator(".network-map-canvas").evaluate(el => el._leaflet_id);
      await openFullMap(mobile); const before = requests.length;
      await typeFullMapSearch(mobile, "odp");
      await mobile.waitForFunction(() => {
        const menu = document.querySelector('.network-map-fullpage-controls .device-search-menu')?.getBoundingClientRect();
        const input = document.querySelector('.network-map-fullpage-controls input')?.getBoundingClientRect();
        const option = document.querySelector('.network-map-fullpage-controls [role="option"]')?.getBoundingClientRect();
        return menu && input && option && menu.left >= 0 && menu.right <= innerWidth + 1 && menu.bottom <= innerHeight &&
          input.top >= 0 && input.bottom < innerHeight && !!document.elementFromPoint(option.left + 20, option.top + 20)?.closest('[data-map-search-key]');
      });
      assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      assert.equal(requests.length, before);
      await mobile.screenshot({ path: path.join(artifacts, `pencarian-layar-penuh-${width}.png`), fullPage: false });
      // Tinggi viewport pendek menguji tata letak saat area layar berkurang;
      // bukan simulasi keyboard OS fisik atau pengujian perangkat sungguhan.
      await mobile.setViewportSize({ width, height: 430 });
      await mobile.waitForFunction(() => {
        const menu = document.querySelector('.network-map-fullpage-controls .device-search-menu')?.getBoundingClientRect();
        return menu && menu.top >= 0 && menu.bottom <= innerHeight && menu.right <= innerWidth + 1;
      });
      await mobile.screenshot({ path: path.join(artifacts, `pencarian-layar-penuh-pendek-${width}.png`), fullPage: false });
      await mobile.setViewportSize({ width, height: 844 });
      await chooseFullMapSearch(mobile, "odp", f.Q2.id, true);
      const popup = fullMapDialog(mobile).locator(`[data-odp-popup="${f.Q2.id}"][aria-busy="false"]`);
      await popup.waitFor();
      assert.match(await popup.innerText(), /1\/2\/1 — ODC-PETA-ROOT/);
      assert.ok(await popup.getByRole("img", { name: /Core 7 · Biru · Tube 2/ }).isVisible());
      await mobile.waitForFunction(() => document.activeElement?.classList.contains("network-map-canvas"));
      const box = await popup.boundingBox();
      assert.ok(box.x >= -1 && box.x + box.width <= width + 1 && box.y >= 0 && box.y + box.height <= 844);
      assert.equal(requests.slice(before).filter(r => r.url().includes("?odp_id=")).length, 1);
      await mobile.screenshot({ path: path.join(artifacts, `pilihan-layar-penuh-${width}.png`), fullPage: false });
      await typeFullMapSearch(mobile, "odp"); const noGpsBefore = requests.length;
      await chooseFullMapSearch(mobile, "odp", f.Q5.id, true);
      await mobile.waitForFunction(key => document.activeElement === document.querySelector(`[data-fullpage-missing="${key}"]`), `odp-${f.Q5.id}`);
      assert.equal(await mobile.locator(".network-map-marker,.network-map-cluster").count(), 0);
      assert.equal(requests.length, noGpsBefore);
      assert.equal(await mobile.locator(".network-map-canvas").evaluate(el => el._leaflet_id), mapId);
      await fullMapDialog(mobile).getByRole("button", { name: "Keluar layar penuh", exact: true }).tap();
      await fullMapDialog(mobile).waitFor({ state: "hidden" });
      assert.equal(await mobile.evaluate(() => document.body.style.overflow), "");
      assert.equal(await mapSearch(mobile).inputValue(), f.Q5.name);
      await ctx.close();
    }
    debugPage = page;
  });
  await check(
    "tidak ada token URL atau exception JavaScript dari alur nyata",
    () => {
      assert.ok(requests.length > 30);
      assert.ok(
        requests.every(
          (req) =>
            ![...new URL(req.url()).searchParams.keys()].some(
              (key) => key.toLowerCase() === "token",
            ),
        ),
      );
      for (const request of tileCalls) assertSatelliteRequest(request);
      assert.deepEqual(externalRequests, []);
      assert.deepEqual(exceptions, []);
    },
  );
  console.log(`\nBROWSER PETA: ${passed} pemeriksaan lulus.\n`);
} catch (error) {
  if (debugPage && !debugPage.isClosed()) {
    await debugPage
      .screenshot({ path: path.join(artifacts, "failure.png"), fullPage: true })
      .catch(() => {});
    console.error(
      "Halaman saat gagal:",
      debugPage.url(),
      await debugPage.locator("h1,h2,[role=alert]").allTextContents(),
      "Exception:",
      exceptions,
    );
  }
  throw error;
} finally {
  releaseGate?.();
  if (browser) await browser.close();
  await stop();
  fs.rmSync(TMP, { recursive: true, force: true });
}
