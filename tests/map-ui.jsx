import assert from "node:assert/strict";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider, useAuth } from "../src/lib/auth.jsx";
import Peta from "../src/pages/Peta.jsx";
import MapViewport from "../src/components/MapViewport.jsx";
import { mapFixture } from "./map-fixture.mjs";

function FakeCanvas(props) {
  return (
    <section
      data-canvas-points={props.points.length}
      data-canvas-lines={props.lines?.length || 0}
      data-logical-props={String(
        "lines" in props || "showConnections" in props,
      )}
      data-fit={props.fitRevision}
      data-basemap={String(props.basemap)}
      data-focus-key={props.focus?.key || ""}
      data-focus-zoom={props.focus?.zoom || ""}
      data-focus-search={String(!!props.focus?.fromSearch)}
      data-focus-fullscreen={String(!!props.focus?.fromFullscreenSearch)}
    >
      {props.points.map((node) => (
        <button
          key={node.key}
          data-marker={node.key}
          onClick={() => props.onSelect(node.key)}
        >
          {node.name}
        </button>
      ))}
    </section>
  );
}
function FakeFullCanvas(props) {
  return <MapViewport ready pointCount={props.points.length} routeCount={props.routes.length} fullPageControls={props.fullPageControls}>
    <div className="network-map-canvas" tabIndex={0}><FakeCanvas {...props} /></div>
  </MapViewport>;
}
function Page({ fullViewport = false }) {
  const { user, status } = useAuth();
  return status === "ready" && user ? (
    <Peta MapCanvasComponent={fullViewport ? FakeFullCanvas : FakeCanvas} />
  ) : (
    <p>Memeriksa sesi</p>
  );
}
export async function run() {
  let root,
    host,
    fixture,
    role,
    mapError,
    malformed,
    holdPatch,
    rejectPatch,
    release,
    calls;
  const errors = [],
    originalError = console.error;
  console.error = (...args) => errors.push(args.map(String).join(" "));
  let passed = 0;
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const text = () => host?.textContent || "";
  async function wait(check, message) {
    const started = Date.now();
    while (Date.now() - started < 4000) {
      if (check()) return;
      await delay(10);
    }
    throw Error(`${message}; ${text().slice(-1300)}`);
  }
  const button = (name) =>
    [...host.querySelectorAll("button")].find(
      (b) => b.textContent.trim() === name,
    );
  const dialog = () => host.querySelector('[role="dialog"]');
  const input = (label, context = host) => {
    const el = [...context.querySelectorAll("label")].find(
      (l) => l.textContent.trim() === label,
    );
    return el && context.querySelector(`[id="${el.htmlFor}"]`);
  };
  function click(el) {
    assert.ok(el);
    el.click();
  }
  async function fill(el, value) {
    assert.ok(el);
    const proto =
      el.tagName === "SELECT"
        ? window.HTMLSelectElement.prototype
        : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
    el.dispatchEvent(
      new window.Event(el.tagName === "SELECT" ? "change" : "input", {
        bubbles: true,
      }),
    );
    await delay(10);
  }
  const search = () => host.querySelector('[role="combobox"]');
  const choices = () => [...host.querySelectorAll('[role="option"]')];
  async function searchFor(value) {
    search().focus();
    await fill(search(), value);
    await wait(() => search()?.getAttribute("aria-expanded") === "true", "Hasil pencarian belum dibuka");
  }
  async function key(name, extra = {}) {
    search().dispatchEvent(new window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...extra }));
    await delay(20);
  }
  async function check(name, fn) {
    await fn();
    passed++;
    console.log("OK   ", name);
  }
  function submit() {
    dialog()
      .querySelector("form")
      .dispatchEvent(
        new window.Event("submit", { bubbles: true, cancelable: true }),
      );
  }
  const response = (data, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { "content-type": "application/json" },
    });
  const transport = async (url, options = {}) => {
    const route = String(url),
      method = options.method || "GET";
    calls.push({
      route,
      method,
      body: options.body ? JSON.parse(options.body) : null,
    });
    if (route === "/api/me")
      return response({
        user: {
          id: 1,
          email: "fixture@test.local",
          full_name: "Fixture",
          role,
        },
      });
    if (route === "/api/route-imports")
      return response({ version: 1, imports: [] });
    if (route === "/api/map-data")
      return mapError
        ? response({ error: "Snapshot fixture gagal" }, 503)
        : response(malformed ? { ...fixture, ports: null } : fixture);
    if (method === "PATCH" && /^\/api\/(olts|odcs|odps)\/\d+$/.test(route)) {
      if (holdPatch)
        await new Promise((resolve) => {
          release = resolve;
        });
      if (rejectPatch)
        return response({ error: "Simpan GPS fixture gagal" }, 500);
      const [, table, id] = route.match(/^\/api\/(\w+)\/(\d+)$/),
        body = JSON.parse(options.body);
      const record = fixture[table].find((r) => r.id === Number(id));
      Object.assign(record, {
        coordinate_mode: body.coordinate_mode,
        latitude: body.latitude === "" ? null : Number(body.latitude),
        longitude: body.longitude === "" ? null : Number(body.longitude),
      });
      return response(record);
    }
    throw Error(`Unexpected request ${method} ${route}`);
  };
  async function mount(nextRole = "admin", options = {}) {
    root?.unmount();
    host?.remove();
    fixture = mapFixture();
    options.setup?.(fixture);
    role = nextRole;
    mapError = !!options.mapError;
    malformed = !!options.malformed;
    holdPatch = false;
    rejectPatch = false;
    release = null;
    calls = [];
    localStorage.setItem("fiberops_arena_token", "fixture-header-only");
    localStorage.setItem(
      "fiberops_arena_user",
      JSON.stringify({ id: 1, role: "admin" }),
    );
    globalThis.fetch = transport;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    root.render(
      <MemoryRouter>
        <AuthProvider>
          <Page fullViewport={options.fullViewport} />
        </AuthProvider>
      </MemoryRouter>,
    );
    await wait(
      () =>
        host.querySelector("[data-canvas-points]") ||
        host.querySelector('[role="alert"]'),
      "Peta belum selesai dimuat",
    );
  }
  try {
    await mount();
    await check(
      "satu GET snapshot, tiga jenis tampil dan koordinat sama tetap tiga marker",
      () => {
        assert.equal(
          calls.filter((c) => c.route === "/api/map-data").length,
          1,
        );
        assert.equal(
          host.querySelector("[data-canvas-points]").dataset.canvasPoints,
          "9",
        );
        for (const key of ["olt-1", "odc-1", "odp-1"])
          assert.ok(host.querySelector(`[data-marker="${key}"]`));
        assert.ok(text().includes("Belum ada koordinat (4)"));
        assert.ok(text().includes("Nama tampil di samping ikon."));
        assert.equal(
          host.querySelector("[data-canvas-lines]").dataset.canvasLines,
          "0",
        );
        assert.equal(
          host.querySelector("[data-logical-props]").dataset.logicalProps,
          "false",
        );
      },
    );
    await check(
      "satelit default aktif; toggle kuota tidak mengubah GPS atau mengambil ulang snapshot",
      async () => {
        const canvas = () => host.querySelector("[data-basemap]");
        assert.equal(canvas().dataset.basemap, "true");
        const toggle = [...host.querySelectorAll("label")]
          .find((el) => el.textContent.includes("Tampilkan citra satelit"))
          .querySelector("input");
        const before = calls.length;
        click(toggle);
        await wait(
          () => canvas().dataset.basemap === "false",
          "Satelit dinonaktifkan",
        );
        click(toggle);
        await wait(
          () => canvas().dataset.basemap === "true",
          "Satelit diaktifkan",
        );
        assert.equal(calls.length, before);
        assert.ok(
          text().includes("menghemat kuota") && text().includes("level 22"),
        );
      },
    );
    await check(
      "filter jenis hanya mengubah titik, bukan jumlah ekspor lengkap",
      async () => {
        await fill(input("Jenis perangkat"), "odp");
        assert.equal(
          host.querySelector("[data-canvas-points]").dataset.canvasPoints,
          "3",
        );
        assert.equal(
          host.querySelector("[data-canvas-lines]").dataset.canvasLines,
          "0",
        );
        assert.ok(button("Unduh KMZ Lengkap (9 titik)"));
        assert.ok(!button("Unduh KMZ Terfilter (3 titik)").disabled);
      },
    );
    await check(
      "Tampilkan Semua Titik mereset seluruh filter dan memicu fit ulang",
      async () => {
        const before = Number(host.querySelector("[data-fit]").dataset.fit);
        await fill(
          host.querySelector('[aria-label="Cari nama, lokasi, atau induk…"]'),
          "tidak-ada",
        );
        assert.equal(
          host.querySelector("[data-canvas-points]").dataset.canvasPoints,
          "0",
        );
        click(button("Tampilkan Semua Titik"));
        await wait(
          () =>
            host.querySelector("[data-canvas-points]").dataset.canvasPoints ===
            "9",
          "Reset semua titik gagal",
        );
        assert.equal(input("Jenis perangkat").value, "");
        assert.equal(
          host.querySelector('[aria-label="Cari nama, lokasi, atau induk…"]')
            .value,
          "",
        );
        assert.equal(
          Number(host.querySelector("[data-fit]").dataset.fit),
          before + 1,
        );
      },
    );
    await check(
      "filter induk inventaris tanpa menebak koneksi atau menggambar garis",
      async () => {
        await fill(input("OLT induk inventaris"), "2");
        assert.equal(
          host.querySelector("[data-canvas-points]").dataset.canvasPoints,
          "2",
        );
        assert.ok(text().includes("bukan garis hubungan perangkat"));
        assert.ok(text().includes("bukan bukti sumber fisik OLT"));
        click(button("Tampilkan Semua Titik"));
        await wait(
          () =>
            host.querySelector("[data-canvas-points]").dataset.canvasPoints ===
            "9",
          "Reset filter gagal",
        );
      },
    );
    await check(
      "opsi skema dihapus; kanvas tidak menerima grafik logis",
      () => {
        assert.ok(
          !text().includes("Koneksi skematis") &&
            !text().includes("Opsi lanjutan: hubungan perangkat"),
        );
        assert.equal(
          host.querySelector("[data-logical-props]").dataset.logicalProps,
          "false",
        );
        assert.equal(
          host.querySelector("[data-canvas-lines]").dataset.canvasLines,
          "0",
        );
        assert.ok(text().includes("Tidak ada garis hubungan perangkat"));
      },
    );
    await check(
      "detail marker memakai ID, nama/alamat berisi markup tetap teks",
      async () => {
        click(host.querySelector('[data-marker="odp-2"]'));
        await wait(
          () => host.querySelector('[data-selected-device="odp-2"]'),
          "Detail marker belum tampil",
        );
        assert.equal(host.querySelectorAll("script,img[src=x]").length, 0);
        assert.ok(
          host
            .querySelector('[data-selected-device="odp-2"]')
            .textContent.includes(fixture.odps[1].name),
        );
        assert.ok(host.querySelector('a[href="/odp?odp=2"]'));
        assert.equal(
          host
            .querySelector('[data-selected-device="odp-2"] p')
            .textContent.trim(),
          "ODP",
        );
        assert.ok(!text().includes("ODP #2"));
      },
    );
    await check(
      "pembukaan GPS manual memuat nilai tersimpan; menutup tanpa save tidak menulis",
      async () => {
        click(
          button("Atur GPS"),
        );
        await wait(dialog, "GPS dialog belum muncul");
        assert.equal(input("Sumber koordinat peta", dialog()).value, "manual");
        assert.equal(input("Latitude (lintang)", dialog()).value, "-0.83");
        click(dialog().querySelector('[aria-label="Tutup"]'));
        await wait(() => !dialog(), "Dialog belum ditutup");
        assert.equal(calls.filter((c) => c.method === "PATCH").length, 0);
      },
    );
    await check(
      "mode none tidak menghapus alamat, save hanya mengirim tiga field GPS",
      async () => {
        click(host.querySelector('[data-marker="odp-1"]'));
        await wait(
          () => host.querySelector('[data-selected-device="odp-1"]'),
          "Detail ODP belum muncul",
        );
        click(
          button("Atur GPS"),
        );
        await wait(dialog, "Dialog ODP belum tampil");
        await fill(input("Sumber koordinat peta", dialog()), "none");
        submit();
        await wait(
          () =>
            !dialog() &&
            host.querySelector("[data-canvas-points]")?.dataset.canvasPoints ===
              "8",
          "Clear GPS belum terpantul ke peta",
        );
        const sent = calls.find((c) => c.method === "PATCH");
        assert.deepEqual(Object.keys(sent.body).sort(), [
          "coordinate_mode",
          "latitude",
          "longitude",
        ]);
        assert.equal(fixture.odps[0].location, "( -0.79, 100.64 )");
        assert.equal(fixture.odps[0].coordinate_mode, "none");
      },
    );
    await check(
      "simpan pending mengunci field/X/Escape/backdrop dan menolak submit ganda",
      async () => {
        click(host.querySelector('[data-marker="olt-1"]'));
        await wait(
          () => host.querySelector('[data-selected-device="olt-1"]'),
          "Detail OLT belum tampil",
        );
        click(
          button("Atur GPS"),
        );
        await wait(dialog, "Dialog GPS OLT belum tampil");
        await fill(input("Latitude (lintang)", dialog()), "-0.88");
        holdPatch = true;
        const before = calls.filter((c) => c.method === "PATCH").length;
        submit();
        await wait(() => release, "Request belum pending");
        submit();
        await delay(20);
        assert.equal(
          calls.filter((c) => c.method === "PATCH").length,
          before + 1,
        );
        assert.equal(dialog().getAttribute("aria-busy"), "true");
        assert.ok(
          [...dialog().querySelectorAll("input,select,textarea,button")].every(
            (el) => el.matches(":disabled"),
          ),
        );
        document.dispatchEvent(
          new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
        );
        host
          .querySelector(".modal-overlay")
          .dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true }));
        assert.ok(dialog());
        release();
        await wait(
          () => !dialog() && text().includes("GPS tersimpan"),
          "GPS sukses belum menutup dialog",
        );
        assert.equal(fixture.olts[0].latitude, -0.88);
      },
    );
    await check(
      "save gagal mempertahankan nilai/form, membuka kunci dan dapat dicoba ulang",
      async () => {
        click(
          button("Atur GPS"),
        );
        await wait(dialog, "Dialog belum tampil");
        await fill(input("Latitude (lintang)", dialog()), "-0.89");
        holdPatch = false;
        rejectPatch = true;
        submit();
        await wait(
          () => text().includes("Simpan GPS fixture gagal"),
          "Error belum tampil",
        );
        assert.ok(dialog());
        assert.equal(input("Latitude (lintang)", dialog()).value, "-0.89");
        assert.ok(!dialog().querySelector('[aria-label="Tutup"]').disabled);
        assert.equal(dialog().getAttribute("aria-busy"), "false");
        rejectPatch = false;
        submit();
        await wait(() => !dialog(), "Retry save belum berhasil");
        assert.equal(fixture.olts[0].latitude, -0.89);
      },
    );
    await check(
      "reload gagal membuang snapshot lama dan menutup ekspor data stale",
      async () => {
        mapError = true;
        click(button("Muat ulang peta"));
        await wait(
          () => text().includes("Snapshot fixture gagal"),
          "Error reload belum tampil",
        );
        assert.equal(host.querySelectorAll("[data-canvas-points]").length, 0);
        assert.ok(
          ![...host.querySelectorAll("button")].some((b) =>
            b.textContent.includes("Unduh KMZ"),
          ),
        );
        mapError = false;
        click(button("Coba lagi"));
        await wait(
          () => host.querySelector("[data-canvas-points]"),
          "Retry load gagal",
        );
      },
    );
    await check(
      "snapshot tidak lengkap tidak dianggap peta kosong/ekspor lengkap",
      async () => {
        malformed = true;
        click(button("Muat ulang peta"));
        await wait(
          () => text().includes("Snapshot peta belum lengkap/valid"),
          "Validasi snapshot tidak bekerja",
        );
        assert.ok(!host.querySelector("[data-canvas-points]"));
        assert.ok(button("Tampilkan Semua Titik").disabled);
      },
    );
    await check("ketik odp menampilkan pilihan semua ODP termasuk tanpa GPS, tanpa fetch/write", async () => {
      await mount();
      const before = calls.length;
      await searchFor("odp");
      assert.equal(choices().length, 5);
      assert.ok(choices().every(el => el.dataset.mapSearchKey.startsWith("odp-")));
      assert.match(choices().find(el => el.dataset.mapSearchKey === "odp-4").textContent, /Belum ada koordinat valid/);
      assert.equal(calls.length, before);
      assert.equal(host.querySelector("[data-focus-key]").dataset.focusKey, "");
      assert.ok(!host.querySelector("[data-selected-device]"));
    });
    await check("pilih hasil memfokuskan ID, zoom dan detail tanpa modal wajib atau write", async () => {
      click(host.querySelector('[data-map-search-key="odp-1"]'));
      await wait(() => host.querySelector('[data-selected-device="odp-1"]'), "Pilihan pencarian tidak terpasang");
      assert.equal(search().value, fixture.odps[0].name);
      assert.equal(search().getAttribute("aria-expanded"), "false");
      assert.equal(host.querySelectorAll('[role="listbox"]').length, 0);
      const canvas = host.querySelector("[data-focus-key]");
      assert.equal(canvas.dataset.focusKey, "odp-1");
      assert.equal(canvas.dataset.focusZoom, "18");
      assert.equal(canvas.dataset.focusSearch, "true");
      assert.equal(host.querySelectorAll("[role=dialog]").length, 0);
      assert.equal(calls.filter(c => c.method !== "GET").length, 0);
    });
    await check("hasil tanpa GPS membuka dan memfokuskan sidebar, tidak membuat marker pengganti", async () => {
      await searchFor("odp");
      click(host.querySelector('[data-map-search-key="odp-4"]'));
      await wait(() => host.querySelector('[data-selected-device="odp-4"]') === document.activeElement, "Detail tanpa GPS belum difokuskan");
      assert.equal(host.querySelector("[data-canvas-points]").dataset.canvasPoints, "0");
      assert.equal(host.querySelectorAll("[data-marker]").length, 0);
      assert.ok(button("Fokus titik").disabled);
      assert.ok(text().includes("Tiang depan sekolah"));
      assert.equal(calls.filter(c => c.method !== "GET").length, 0);
    });
    await check("keyboard, IME dan ganti query tidak memilih ID hasil lama", async () => {
      await searchFor("odp");
      await key("ArrowDown");
      assert.ok(document.getElementById(search().getAttribute("aria-activedescendant")));
      search().dispatchEvent(new window.CompositionEvent("compositionstart", { bubbles: true }));
      await key("Enter");
      assert.ok(host.querySelector('[data-selected-device="odp-4"]'));
      assert.equal(search().getAttribute("aria-expanded"), "true");
      search().dispatchEvent(new window.CompositionEvent("compositionend", { bubbles: true }));
      await fill(search(), "odp uji c");
      assert.equal(search().getAttribute("aria-activedescendant"), null);
      assert.equal(choices().length, 1);
      await key("Enter");
      await wait(() => host.querySelector('[data-selected-device="odp-3"]'), "Enter belum memilih hasil query terbaru");
      assert.equal(search().value, "ODP-UJI-C");
    });
    await check("Escape/Tab/klik luar menutup hasil tanpa memilih; clear dan tanpa hasil tetap aman", async () => {
      await searchFor("odp");
      await key("Escape");
      assert.equal(search().getAttribute("aria-expanded"), "false");
      assert.equal(search().value, "odp");
      await key("ArrowDown");
      assert.equal(search().getAttribute("aria-expanded"), "true");
      await key("Tab");
      assert.equal(search().getAttribute("aria-expanded"), "false");
      await searchFor("tidak-ada-xyz");
      assert.equal(choices().length, 0);
      assert.match(text(), /Tidak ada perangkat yang cocok/);
      await key("Enter");
      assert.equal(host.querySelector("[data-focus-key]").dataset.focusKey, "");
      document.body.dispatchEvent(new window.Event("pointerdown", { bubbles: true }));
      await wait(() => search().getAttribute("aria-expanded") === "false", "Klik luar belum menutup daftar");
      click(host.querySelector('[aria-label="Bersihkan pencarian"]'));
      await wait(() => search().value === "", "Pencarian belum dibersihkan");
      assert.equal(host.querySelector("[data-canvas-points]").dataset.canvasPoints, "9");
    });
    await check("saran menghormati filter induk/jenis, dan nama HTML tetap teks aman", async () => {
      await mount();
      await fill(input("OLT induk inventaris"), "2");
      await searchFor("odp");
      assert.deepEqual(choices().map(el => el.dataset.mapSearchKey).sort(), ["odp-4", "odp-5"]);
      await fill(input("Jenis perangkat"), "olt");
      await searchFor("odp");
      assert.equal(choices().length, 0);
      click(button("Tampilkan Semua Titik"));
      await searchFor("</name><script>");
      assert.equal(choices().length, 1);
      assert.ok(choices()[0].textContent.includes(fixture.odps[1].name));
      assert.equal(host.querySelectorAll('.map-device-search script,.map-device-search img[src="x"]').length, 0);
      click(choices()[0]);
      await wait(() => host.querySelector('[data-selected-device="odp-2"]'), "Nama markup tidak memilih ID tepat");
    });
    await check("nama identik tetap dua pilihan berdasarkan ID dan konteksnya", async () => {
      await mount("admin", { setup: data => {
        data.odps.push({ ...data.odps[0], id: 99, odc_id: 2 });
      } });
      await searchFor("odp uji a");
      assert.equal(choices().length, 2);
      assert.match(choices()[0].textContent, /Rekaman ID 1/);
      const second = host.querySelector('[data-map-search-key="odp-99"]');
      assert.match(second.textContent, /ODC-UJI-B.*Rekaman ID 99/);
      click(second);
      await wait(() => host.querySelector('[data-selected-device="odp-99"]'), "Nama sama terpilih berdasarkan nama, bukan ID");
      assert.equal(host.querySelector("[data-focus-key]").dataset.focusKey, "odp-99");
    });
    await check("nama perangkat yang sama dengan kode jenis lain tidak menyembunyikan hasil terpilih", async () => {
      await mount("admin", { setup: data => { data.odps[0].name = "OLT"; } });
      await searchFor("odp");
      click(host.querySelector('[data-map-search-key="odp-1"]'));
      await wait(() => host.querySelector('[data-selected-device="odp-1"]'), "Nama bebas menghilangkan pilihan");
      await delay(30);
      assert.equal(host.querySelector("[data-focus-key]").dataset.focusKey, "odp-1");
      assert.ok(host.querySelector('[data-marker="odp-1"]'));
    });
    await check("daftar panjang hanya 20 opsi/halaman; tombol dan keyboard mencapai hasil terakhir", async () => {
      await mount("admin", { setup: data => {
        for (let i = 1; i <= 67; i++) data.odps.push({ ...data.odps[0], id: 100 + i, name: `ODP-DAFTAR-${String(i).padStart(3, "0")}` });
      } });
      const before = calls.length;
      await searchFor("odp daftar");
      assert.equal(choices().length, 20);
      assert.equal(choices()[0].getAttribute("aria-setsize"), "67");
      click(host.querySelector('[aria-label="Hasil pencarian berikutnya"]'));
      await wait(() => choices()[0]?.dataset.mapSearchKey === "odp-121", "Halaman berikutnya belum tampil");
      await key("End");
      assert.equal(choices().length, 7);
      assert.equal(document.getElementById(search().getAttribute("aria-activedescendant")).dataset.mapSearchKey, "odp-167");
      await key("Home");
      assert.equal(choices()[0].dataset.mapSearchKey, "odp-101");
      await key("End");
      await key("Enter");
      await wait(() => host.querySelector('[data-selected-device="odp-167"]'), "Hasil akhir tidak terjangkau");
      assert.equal(calls.length, before);
      assert.equal(search().value, "ODP-DAFTAR-067");
    });
    await check("reload gagal membuang daftar saran, bukan memilih snapshot lama", async () => {
      await searchFor("odp");
      mapError = true;
      click(button("Muat ulang peta"));
      await wait(() => text().includes("Snapshot fixture gagal"), "Reload pencarian belum gagal");
      assert.equal(host.querySelectorAll('[role="option"],[role="combobox"],[data-selected-device]').length, 0);
    });
    await check(
      "profil pembaca dari /me mengalahkan cache admin dan tidak menampilkan tombol tulis",
      async () => {
        await mount("user");
        assert.ok(
          ![...host.querySelectorAll("button")].some((b) =>
            /GPS|Atur koordinat/.test(b.textContent),
          ),
        );
        assert.ok(!button("Unduh KMZ Lengkap (9 titik)").disabled);
        assert.equal(calls.filter((c) => c.method === "PATCH").length, 0);
      },
    );
    const fullSearch = () => host.querySelector('.network-map-fullpage-controls input[role="combobox"]');
    const fullOptions = () => [...host.querySelectorAll('.network-map-fullpage-controls [data-map-search-key]')];
    async function fullQuery(value) {
      fullSearch().focus(); await fill(fullSearch(), value);
      await wait(() => fullSearch().getAttribute("aria-expanded") === "true", "Saran layar penuh belum terbuka");
    }
    async function fullKey(name, extra = {}) {
      fullSearch().dispatchEvent(new window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...extra }));
      await delay(25);
    }
    async function openFull() {
      // .click() pada JSDOM tidak memberi fokus seperti interaksi browser nyata.
      button("Peta layar penuh").focus();
      click(button("Peta layar penuh"));
      await wait(() => fullSearch() && document.body.style.overflow === "hidden", "Pencarian layar penuh belum siap");
    }
    await check("layar penuh: pencarian hanya ODC/ODP, query sinkron tanpa request/remount peta", async () => {
      await mount("user", { fullViewport: true });
      const before = calls.length, canvas = host.querySelector(".network-map-canvas");
      await openFull(); await fullQuery("odp");
      assert.equal(fullOptions().length, 5);
      assert.ok(fullOptions().every(node => node.dataset.mapSearchKey.startsWith("odp-")));
      assert.equal(search().value, "odp");
      assert.notEqual(search().id, fullSearch().id);
      assert.equal(host.querySelector(".network-map-canvas"), canvas);
      assert.equal(calls.length, before);
      await fullQuery("olt");
      assert.equal(fullOptions().length, 0);
      assert.ok(dialog().textContent.includes("Tidak ada ODC/ODP yang cocok"));
    });
    await check("layar penuh: pilih ODP/ODC langsung fokus pada peta, bukan sidebar di belakang dialog", async () => {
      await fullQuery("odp");
      click(host.querySelector('.network-map-fullpage-controls [data-map-search-key="odp-1"]'));
      await wait(() => host.querySelector('[data-focus-key="odp-1"][data-focus-fullscreen="true"]') && document.activeElement === host.querySelector(".network-map-canvas"), "Pilihan penuh tidak fokus di kanvas");
      assert.ok(host.querySelector('[data-map-fullpage="true"]'));
      assert.equal(fullSearch().value, fixture.odps[0].name);
      await fullQuery("odc");
      click(host.querySelector('.network-map-fullpage-controls [data-map-search-key="odc-1"]'));
      await wait(() => host.querySelector('[data-focus-key="odc-1"]') && document.activeElement === host.querySelector(".network-map-canvas"), "ODC tidak fokus di kanvas");
      assert.ok(host.querySelector('[data-map-fullpage="true"]'));
    });
    await check("layar penuh: nama kembar/no GPS memakai ID tepat dan pesan di dalam dialog, tanpa titik palsu", async () => {
      await mount("user", { fullViewport: true, setup: data => data.odps.push({ ...data.odps[0], id: 99, odc_id: 2, coordinate_mode: "none" }) });
      await openFull(); const before = calls.length;
      await fullQuery("odp uji a"); assert.equal(fullOptions().length, 2);
      const duplicate = host.querySelector('.network-map-fullpage-controls [data-map-search-key="odp-99"]');
      assert.match(duplicate.textContent, /Rekaman ID 99/); click(duplicate);
      await wait(() => dialog()?.querySelector('[data-fullpage-missing="odp-99"]') === document.activeElement, "GPS kosong tidak fokus ke pesan dalam layar penuh");
      assert.match(document.activeElement.textContent, /Belum ada koordinat valid.*Titik tidak dibuat/);
      assert.equal(host.querySelector('[data-marker="odp-99"]'), null);
      assert.equal(host.querySelector('[data-canvas-points]').dataset.canvasPoints, "1", "Nama kembar dengan GPS sah tetap boleh terlihat");
      assert.ok(host.querySelector('[data-map-fullpage="true"]'));
      assert.equal(calls.length, before);
      assert.ok(!host.querySelector('[role="dialog"] [aria-label^="Atur koordinat"]'));
    });
    await check("membuka layar penuh sebelum frame pilihan tanpa GPS selesai tidak memfokuskan sidebar tersembunyi", async () => {
      await mount("user", { fullViewport: true });
      await searchFor("odp"); const before = calls.length;
      click(host.querySelector('[data-map-search-key="odp-4"]'));
      // Dua klik sebelum RAF: pilihan berasal dari kolom biasa, tetapi frame
      // fokusnya baru berjalan setelah dialog layar penuh sudah aktif.
      button("Peta layar penuh").focus(); click(button("Peta layar penuh"));
      await wait(() => fullSearch() && dialog()?.querySelector('[data-fullpage-missing="odp-4"]') === document.activeElement, "Frame lama memfokuskan detail di belakang layar penuh");
      assert.ok(document.activeElement.closest('[data-map-fullpage="true"]'));
      assert.equal(host.querySelector('[data-focus-key="odp-4"]').dataset.focusFullscreen, "false");
      assert.equal(calls.length, before);
    });
    await check("layar penuh: Escape menutup saran dulu, berikutnya keluar dengan query dan scroll dipulihkan", async () => {
      await fullQuery("odp"); const canvas = host.querySelector(".network-map-canvas");
      await fullKey("Escape");
      assert.ok(host.querySelector('[data-map-fullpage="true"]'));
      assert.equal(fullSearch().getAttribute("aria-expanded"), "false");
      await fullKey("Escape");
      await wait(() => !fullSearch() && document.body.style.overflow !== "hidden", "Escape kedua belum keluar");
      assert.equal(search().value, "odp");
      assert.equal(host.querySelector(".network-map-canvas"), canvas);
      assert.ok(document.activeElement === button("Peta layar penuh"));
    });
    await check("layar penuh: filter sumber/jenis tetap dihormati, reset tersedia tanpa keluar", async () => {
      await mount("user", { fullViewport: true });
      await fill(input("OLT induk inventaris"), "2"); await openFull(); await fullQuery("odp");
      assert.deepEqual(fullOptions().map(node => node.dataset.mapSearchKey).sort(), ["odp-4", "odp-5"]);
      click(button("Keluar layar penuh")); await wait(() => !fullSearch(), "Belum keluar");
      await fill(input("Jenis perangkat"), "olt"); await openFull(); await fullQuery("odp");
      assert.equal(fullOptions().length, 0);
      click(dialog().querySelector('[aria-label="Reset filter peta"]'));
      await wait(() => fullSearch().value === "", "Reset filter belum membersihkan query");
      await fullQuery("odp"); assert.equal(fullOptions().length, 5);
      assert.ok(host.querySelector('[data-map-fullpage="true"]'));
    });
    await check("layar penuh: 20 opsi/halaman, IME dan End/Enter tetap tanpa request atau hak tulis baru", async () => {
      await mount("user", { fullViewport: true, setup: data => {
        for (let i = 1; i <= 67; i++) data.odps.push({ ...data.odps[0], id: 100 + i, name: `ODP-DAFTAR-${String(i).padStart(3, "0")}` });
      } });
      await openFull(); const before = calls.length;
      await fullQuery("odp daftar"); assert.equal(fullOptions().length, 20);
      fullSearch().dispatchEvent(new window.CompositionEvent("compositionstart", { bubbles: true }));
      await fullKey("Enter", { isComposing: true });
      assert.equal(host.querySelector('[data-focus-key]').dataset.focusKey, "");
      fullSearch().dispatchEvent(new window.CompositionEvent("compositionend", { bubbles: true }));
      await fullKey("End"); assert.equal(fullOptions().length, 7);
      await fullKey("Enter");
      await wait(() => host.querySelector('[data-focus-key="odp-167"]') && document.activeElement === host.querySelector(".network-map-canvas"), "End/Enter tidak membuka ID akhir dalam peta");
      assert.ok(host.querySelector('[data-map-fullpage="true"]'));
      assert.equal(calls.length, before);
      assert.ok(calls.every(call => call.method === "GET"));
    });
    await check(
      "layar penuh mempertahankan node peta, mengunci scroll/fokus, Escape memulihkan",
      async () => {
        root.unmount();
        root = createRoot(host);
        document.body.style.overflow = "auto";
        document.documentElement.style.overflow = "scroll";
        root.render(
          <MapViewport ready pointCount={9} routeCount={29}>
            <div className="network-map-canvas">Kanvas tetap</div>
          </MapViewport>,
        );
        await wait(() => button("Peta layar penuh"), "Tombol layar penuh");
        const canvas = host.querySelector(".network-map-canvas"),
          toggle = button("Peta layar penuh");
        toggle.focus();
        click(toggle);
        await wait(
          () =>
            host.querySelector('[data-map-fullpage="true"]') &&
            document.body.style.overflow === "hidden",
          "Layar penuh aktif",
        );
        assert.equal(dialog().getAttribute("aria-modal"), "true");
        assert.equal(host.querySelector(".network-map-canvas"), canvas);
        assert.ok(text().includes("9 titik perangkat · 29 segmen jalur impor"));
        document.dispatchEvent(
          new window.KeyboardEvent("keydown", {
            key: "Tab",
            bubbles: true,
            cancelable: true,
          }),
        );
        assert.ok(document.activeElement.closest(".network-map-shell"));
        document.dispatchEvent(
          new window.KeyboardEvent("keydown", {
            key: "Escape",
            bubbles: true,
            cancelable: true,
          }),
        );
        await wait(
          () =>
            host.querySelector('[data-map-fullpage="false"]') &&
            document.body.style.overflow === "auto",
          "Keluar lewat Escape",
        );
        assert.equal(document.documentElement.style.overflow, "scroll");
        assert.equal(document.activeElement, toggle);
        assert.equal(host.querySelector(".network-map-canvas"), canvas);
      },
    );
    await check(
      "tombol keluar dan unmount tidak meninggalkan scroll terkunci atau overlay",
      async () => {
        click(button("Peta layar penuh"));
        await wait(
          () => document.body.style.overflow === "hidden",
          "Buka lagi",
        );
        click(button("Keluar layar penuh"));
        await wait(
          () => !dialog() && document.body.style.overflow === "auto",
          "Keluar lewat tombol",
        );
        click(button("Peta layar penuh"));
        await wait(
          () => document.body.style.overflow === "hidden",
          "Siap unmount",
        );
        root.unmount();
        root = null;
        assert.equal(document.body.style.overflow, "auto");
        assert.equal(document.documentElement.style.overflow, "scroll");
        assert.equal(host.querySelectorAll("[role=dialog]").length, 0);
        document.body.style.overflow = "";
        document.documentElement.style.overflow = "";
      },
    );
    await check(
      "tidak ada error React, exception render, atau token URL pada permintaan UI",
      () => {
        assert.deepEqual(errors, []);
        assert.ok(calls.every((c) => !/[?&]token=/.test(c.route)));
      },
    );
    console.log(`\nPETA UI: ${passed} pemeriksaan lulus.`);
  } finally {
    release?.();
    root?.unmount();
    host?.remove();
    console.error = originalError;
  }
}
