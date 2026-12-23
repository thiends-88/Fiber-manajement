import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Boxes, Download, ExternalLink, Eye, FileText, Network, RefreshCw, Table2, Waypoints, X } from "lucide-react";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { api } from "../lib/api.js";
import { Badge, Card, Empty, Field, PageHeader, Toast, useToast } from "../components/ui.jsx";
import { STATUS, colorForCoreInCable, coresPerTube, getCableInfo, tubeForCoreInCable } from "../lib/fiber.js";
import { buildCoreRoutes, daftarRuteOdp } from "../lib/jalur-core.js";
import { CoreChip } from "../components/JalurCore.jsx";
import InterfaceReport from "../components/InterfaceReport.jsx";
import { loadNetworkData } from "../lib/network-data.js";
import { interfaceLabel } from "../lib/interfaces.js";
import { buildInterfaceReport, filterInterfaceReport, interfaceReportExport, summarizeInterfaceReport } from "../lib/interface-report.js";
import DeviceSearch from "../components/DeviceSearch.jsx";
import { buildDeviceSearchItems, deviceSearchKind, filterDeviceSearchItems, matchesDeviceText, searchDeviceKeys } from "../lib/device-search.js";
import { useDeviceSearchFocus } from "../lib/use-device-search-focus.js";
import { createInterfaceReportPdf, pdfReportText } from "../lib/interface-report-pdf.js";
import { downloadCsv, reportDate } from "../lib/report-csv.js";

const TABS = [
  { id: "interface", label: "Per Interface", icon: Waypoints },
  { id: "odc", label: "Alur Core ODC", icon: Boxes },
  { id: "odp", label: "Power ODP", icon: Network },
  { id: "rekap", label: "Rekap Core", icon: Table2 },
];

const warnaCore = (core, cableType) => core == null ? "" : colorForCoreInCable(core, coresPerTube(cableType)).name;
const tubeCore = (core, cableType) => tubeForCoreInCable(core, coresPerTube(cableType));

const EMPTY_NETWORK = { olts: [], ports: [], odcs: [], odps: [], splitters: [], links: [], cores: [], feederPorts: [], interfaceMappings: [] };

// Keanggotaan feeder bukan sumber setiap core. Laporan ODC lama juga memakai
// hasil penelusuran yang telah dikonfirmasi, bukan daftar seluruh feeder ODC.
function sourceLabel(origins, odc) {
  const names = (origins || []).map((o) => `${o.olt?.name || odc.olt_name || "OLT"} / ${interfaceLabel(o.port)}`);
  return [...new Set(names)].join(" | ") || `${odc.olt_name || "OLT"} / Interface asal belum dipetakan`;
}

/**
 * Pratinjau PDF dalam aplikasi, dirender ke <canvas> memakai pdf.js.
 * Dipakai karena PDF viewer bawaan Chrome diblokir di dalam iframe sandbox
 * (live preview), sedangkan render canvas murni JavaScript selalu jalan.
 */
function PratinjauPdf({ bytes }) {
  const hostRef = useRef(null);
  const [err, setErr] = useState("");
  const [memuat, setMemuat] = useState(true);

  useEffect(() => {
    let batal = false, loadingTask, renderTask;
    (async () => {
      try {
        setMemuat(true);
        setErr("");
        const pdfjs = await import("pdfjs-dist");
        const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
        if (batal) return;
        // Vite development can emit an absolute worker URL on the sandbox's
        // private IP. Rebase only the path onto the browser-visible app origin
        // so the preview iframe can fetch the module same-origin.
        const workerAsset = new URL(worker.default, window.location.href);
        pdfjs.GlobalWorkerOptions.workerSrc = `${window.location.origin}${workerAsset.pathname}${workerAsset.search}`;
        loadingTask = pdfjs.getDocument({ data: bytes.slice(0) });
        const pdf = await loadingTask.promise;
        if (batal) return;
        const host = hostRef.current;
        if (!host) return;
        host.innerHTML = "";
        for (let i = 1; i <= pdf.numPages; i++) {
          const page = await pdf.getPage(i);
          if (batal) return;
          const viewport = page.getViewport({ scale: 1.5 });
          const canvas = document.createElement("canvas");
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          canvas.style.width = "100%";
          canvas.style.height = "auto";
          canvas.className = "mb-3 rounded-lg border border-line bg-white shadow";
          host.appendChild(canvas);
          renderTask = page.render({ canvasContext: canvas.getContext("2d"), viewport });
          await renderTask.promise;
          renderTask = null;
        }
        if (!batal) setMemuat(false);
      } catch (e) {
        if (!batal) {
          setErr(e.message);
          setMemuat(false);
        }
      }
    })();
    return () => {
      batal = true;
      renderTask?.cancel();
      if (loadingTask) Promise.resolve(loadingTask.destroy()).catch(() => {});
    };
  }, [bytes]);

  return (
    <div className="flex-1 overflow-y-auto rounded-lg bg-panel2 p-3">
      {memuat && <div className="p-6 text-center text-sm text-mut">Menyiapkan pratinjau…</div>}
      {err && <div className="p-6 text-center text-sm text-red-300">Pratinjau gagal: {err}. Gunakan tombol Unduh.</div>}
      <div ref={hostRef} className="mx-auto max-w-4xl" />
    </div>
  );
}

export default function Laporan() {
  const [tab, setTab] = useState("interface");
  const [error, setError] = useState("");

  const [network, setNetwork] = useState(null);
  const { olts, odcs, odps, splitters, links, cores } = network || EMPTY_NETWORK;
  const [rekap, setRekap] = useState(null);
  const [loading, setLoading] = useState(true);
  const requestId = useRef(0);
  const [filterOlt, setFilterOlt] = useState("all");
  const [filterInterface, setFilterInterface] = useState("all");
  const [interfaceQuery, setInterfaceQuery] = useState("");
  const [interfacePick, setInterfacePick] = useState(null), [detailPick, setDetailPick] = useState(null);
  const resultsRef = useRef(null);

  const [filterOdc, setFilterOdc] = useState("all");
  const [q, setQ] = useState("");
  const [source, setSource] = useState("all");
  const [status, setStatus] = useState("all");
  const [pdfView, setPdfView] = useState(null); // { url, nama } — pratinjau PDF dalam aplikasi
  const [toastState, setToastState] = useState(null);
  const toast = useToast(setToastState);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true); setError(""); setInterfacePick(null); setDetailPick(null);
    try {
      const [data, counts] = await Promise.all([loadNetworkData(), api("/api/laporan")]);
      if (id !== requestId.current) return;
      setNetwork(data); setRekap(counts);
    } catch (e) {
      if (id === requestId.current) setError(e.message);
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, []);
  useEffect(() => { load(); return () => { requestId.current++; }; }, [load]);
  const pdfUrl = pdfView?.url;
  useEffect(() => {
    if (!pdfUrl) return;
    const close = (e) => { if (e.key === "Escape") setPdfView(null); };
    window.addEventListener("keydown", close);
    return () => { window.removeEventListener("keydown", close); setTimeout(() => URL.revokeObjectURL(pdfUrl), 1000); };
  }, [pdfUrl]);

  const deviceItems = useMemo(() => buildDeviceSearchItems(network || EMPTY_NETWORK), [network]);
  const interfaceReport = useMemo(() => buildInterfaceReport(network || EMPTY_NETWORK), [network]);
  const scopedInterfaces = useMemo(() => filterInterfaceReport(interfaceReport.items, { oltId: filterOlt, portId: filterInterface }), [interfaceReport, filterOlt, filterInterface]);
  const interfaceSearchItems = useMemo(() => {
    const keys = searchDeviceKeys(scopedInterfaces);
    return deviceItems.filter(item => keys.has(item.key));
  }, [deviceItems, scopedInterfaces]);
  const interfaceDevice = !loading && !error ? interfaceSearchItems.find(item => item.key === interfacePick?.key) : null;
  const interfaceResults = useMemo(() => filterDeviceSearchItems(interfaceSearchItems, interfaceQuery), [interfaceSearchItems, interfaceQuery]);
  const interfaceItems = useMemo(() => filterInterfaceReport(scopedInterfaces, {
    query: interfaceDevice ? "" : interfaceQuery, device: interfaceDevice,
  }), [scopedInterfaces, interfaceQuery, interfaceDevice]);
  const interfaceSummary = useMemo(() => summarizeInterfaceReport(interfaceItems), [interfaceItems]);
  const interfaceExport = useMemo(() => interfaceReportExport(interfaceItems), [interfaceItems]);
  const interfaceOptions = useMemo(() => interfaceReport.items.filter((i) => i.port && (filterOlt === "all" || String(i.port.olt_id) === filterOlt)), [interfaceReport, filterOlt]);
  const selectedInterface = interfaceOptions.find((i) => String(i.port.id) === filterInterface);
  const selectedOlt = olts.find((o) => String(o.id) === filterOlt);
  const invalidOlt = filterOlt !== "all" && !selectedOlt;
  const invalidInterface = !["all", "unmapped"].includes(filterInterface) && !selectedInterface;
  const interfaceFilterDescription = [
    filterOlt === "all" ? "Semua OLT" : selectedOlt?.name || "OLT tidak tersedia",
    filterInterface === "all" ? "Semua interface dan jalur belum dipetakan" : filterInterface === "unmapped" ? "Sumber belum dipetakan"
      : `${selectedInterface?.olt?.name || selectedInterface?.port.olt_name || "OLT"} / ${interfaceLabel(selectedInterface?.port)}`,
    interfaceDevice ? `Pilihan: ${interfaceDevice.kind.toUpperCase()} ${interfaceDevice.name} (Rekaman ID ${interfaceDevice.id}; seluruh jalur interface yang memuatnya)`
      : interfaceQuery.trim() ? `Pencarian: "${interfaceQuery.trim()}" (seluruh jalur interface yang cocok)` : "",
  ].filter(Boolean).join(" / ");
  const unconnectedCount = filterInterface === "all" && !interfaceQuery.trim() ? interfaceReport.routes.unconnectedOdps.filter((p) => filterOlt === "all" || odcs.some((d) => d.id === p.odc_id && String(d.olt_id) === filterOlt)).length : 0;

  // ---------- Laporan 1: alur core per ODC (sumber → splitter → tujuan) ----------
  const allAlurRows = useMemo(() => {
    const hasil = [];
    for (const d of odcs) {
      if (filterOdc !== "all" && d.id !== Number(filterOdc)) continue;
      const myLinks = links.filter((l) => l.odc_id === d.id);
      const peta = buildCoreRoutes({ odcs, odps, splitters, links: myLinks, cores, odcId: d.id });
      for (const t of peta.trees) {
        const sumber = sourceLabel(interfaceReport.routes.splitterOrigins.get(Number(t.root.id)), d);
        const rs = daftarRuteOdp([t]);
        if (rs.length === 0) {
          hasil.push({
            key: `${d.id}-spl${t.root.id}-idle`, odc: d, sumber, core: t.core,
            jalur: `${t.root.name} (${t.root.ratio})`, tujuan: "— output belum diarahkan",
          });
        }
        for (const r of rs) {
          hasil.push({
            key: `${d.id}-spl${t.root.id}-${r.odpId ?? `odc${r.odcAnakId}`}-${r.via.join("|")}`,
            odc: d, sumber, core: t.core, odpId: r.odpId ?? null, targetOdcId: r.odcAnakId ?? null, jalur: r.via.join(" → "),
            tujuan: r.odpName
              ? `${r.odpName}${r.odcName ? ` · ${r.odcName}` : ""}`
              : `ODC anak: ${r.odcAnakName}${r.odcAnakCore != null ? ` · core ${r.odcAnakCore}` : ""}`,
          });
        }
      }
      for (const l of myLinks) {
        const group = interfaceReport.routes.groups.find((g) => Number(g.odc.id) === Number(d.id) && g.core === Number(l.odc_core));
        const sumber = sourceLabel(group ? [{ olt: group.olt, port: group.port }] : [], d);
        hasil.push({
          key: `${d.id}-link-${l.id}`, odc: d, sumber, core: l.odc_core, odpId: l.odp_id,
          jalur: "kabel langsung (tanpa splitter)",
          tujuan: `${l.odp_name} core ${l.odp_core} (${warnaCore(l.odp_core, odps.find((p) => p.id === l.odp_id)?.cable_type)})`,
        });
      }
    }
    return hasil.sort((a, b) => a.odc.name.localeCompare(b.odc.name, "id", { numeric: true }) || a.core - b.core);
  }, [odcs, odps, splitters, links, cores, interfaceReport, filterOdc]);

  // ---------- Laporan 2: power ODP (core warna apa, datang dari mana) ----------
  const allOdpRows = useMemo(() => {
    // Rute via splitter dihitung per ODC sekali, lalu dikelompokkan per ODP
    const ruteSemua = [];
    for (const d of odcs) {
      const myLinks = links.filter((l) => l.odc_id === d.id);
      const peta = buildCoreRoutes({ odcs, odps, splitters, links: myLinks, cores, odcId: d.id });
      for (const r of daftarRuteOdp(peta.trees)) ruteSemua.push({ ...r, odc: d });
    }
    return odps
      .filter((p) => filterOdc === "all" || p.odc_id === Number(filterOdc))
      .map((p) => {
        const viaSplitter = ruteSemua.filter((r) => r.odpId === p.id);
        const viaLangsung = links.filter((l) => l.odp_id === p.id);
        const powerCores = cores
          .filter((c) => c.source === "odc_to_odp" && c.odp_id === p.id)
          .sort((a, b) => a.core - b.core);
        const splDalam = splitters.filter((s) => s.odp_id === p.id);
        return { odp: p, viaSplitter, viaLangsung, powerCores, splDalam };
      })
      .sort((a, b) => a.odp.name.localeCompare(b.odp.name, "id", { numeric: true }));
  }, [odcs, odps, splitters, links, cores, filterOdc]);

  const reportSearchItems = useMemo(() => {
    const keys = new Set();
    if (tab === "odc") {
      odcs.filter(d => filterOdc === "all" || d.id === Number(filterOdc)).forEach(d => keys.add(`odc-${d.id}`));
      allAlurRows.forEach(row => {
        if (row.odpId) keys.add(`odp-${row.odpId}`);
        if (row.targetOdcId) keys.add(`odc-${row.targetOdcId}`);
      });
    } else if (tab === "odp") {
      allOdpRows.forEach(row => { keys.add(`odp-${row.odp.id}`); keys.add(`odc-${row.odp.odc_id}`); });
    }
    return deviceItems.filter(item => keys.has(item.key));
  }, [tab, filterOdc, odcs, allAlurRows, allOdpRows, deviceItems]);
  const reportDevice = !loading && !error && detailPick?.tab === tab ? reportSearchItems.find(item => item.key === detailPick.key) : null;
  const reportResults = useMemo(() => filterDeviceSearchItems(reportSearchItems, q), [reportSearchItems, q]);
  const barisAlur = useMemo(() => allAlurRows.filter(row => reportDevice
    ? reportDevice.kind === "odc" ? row.odc.id === reportDevice.id || row.targetOdcId === reportDevice.id : row.odpId === reportDevice.id
    : deviceSearchKind(q) ? deviceSearchKind(q) === "odc" || !!row.odpId
      : matchesDeviceText(q, row.odc.name, row.sumber, `core ${row.core}`, warnaCore(row.core, row.odc.cable_type), row.jalur, row.tujuan)), [allAlurRows, q, reportDevice]);
  const barisOdp = useMemo(() => allOdpRows.filter(row => reportDevice
    ? reportDevice.kind === "odp" ? row.odp.id === reportDevice.id : row.odp.odc_id === reportDevice.id
    : deviceSearchKind(q) ? true : matchesDeviceText(q,
      row.odp.name, row.odp.odc_name, row.odp.location,
      ...row.viaSplitter.map(r => `core ${r.core} ${r.via.join(" ")}`),
      ...row.viaLangsung.map(l => `core ${l.odc_core}`),
      ...row.powerCores.map(c => `core ${c.core} ${warnaCore(c.core, row.odp.cable_type)} ${c.destination ?? ""}`),
      ...row.splDalam.map(s => `${s.name} ${s.ratio}`))), [allOdpRows, q, reportDevice]);
  useDeviceSearchFocus(tab === "interface" && interfaceDevice ? interfacePick : reportDevice ? detailPick : null, resultsRef);
  function changeInterfaceQuery(value) { setInterfacePick(null); setInterfaceQuery(value); }
  function changeReportQuery(value) { setDetailPick(null); setQ(value); }
  function chooseInterfaceResult(key) {
    const item = interfaceResults.find(result => result.key === key);
    if (item && !loading && !error && !pdfView) { setInterfaceQuery(item.name); setInterfacePick({ key }); }
  }
  function chooseReportResult(key) {
    const item = reportResults.find(result => result.key === key);
    if (item && !loading && !error && !pdfView) { setQ(item.name); setDetailPick({ key, tab }); }
  }

  // ---------- Laporan 3: rekap core (tabel lama) ----------
  const rekapFiltered = useMemo(() => {
    if (!rekap) return [];
    return rekap.filter(
      (r) => (source === "all" || r.source === source) && (status === "all" || r.status === status),
    );
  }, [rekap, source, status]);

  // Data ekspor (dipakai bersama CSV dan PDF) — mengikuti tab + filter + pencarian aktif
  function dataEkspor() {
    if (tab === "interface") return interfaceExport;
    if (tab === "odc") {
      return {
        judul: "Laporan Alur Core ODC",
        slug: "laporan-alur-core-odc",
        head: ["ODC", "Interface sumber (OLT)", "Core", "Warna", "Tube", "Jalur Splitter", "Tujuan"],
        rows: barisAlur.map((b) => [
          b.odc.name, b.sumber, b.core,
          warnaCore(b.core, b.odc.cable_type), b.core == null ? "" : `Tube ${tubeCore(b.core, b.odc.cable_type)}`,
          b.jalur, b.tujuan,
        ]),
      };
    }
    if (tab === "odp") {
      const rows = [];
      for (const b of barisOdp) {
        const cableOdc = odcs.find((d) => d.id === b.odp.odc_id)?.cable_type;
        const jalurMasuk = [
          ...b.viaSplitter.map((r) => `core ${r.core} (${warnaCore(r.core, r.odc.cable_type)}) via ${r.via.join(" → ")}`),
          ...b.viaLangsung.map((l) => `core ${l.odc_core} (${warnaCore(l.odc_core, cableOdc)}) kabel langsung → core ODP ${l.odp_core}`),
        ].join(" | ") || "belum tersambung";
        const splOdp = b.splDalam.map((s) => `${s.name} (${s.ratio})`).join(", ");
        if (b.powerCores.length === 0) {
          rows.push([b.odp.name, b.odp.odc_name, jalurMasuk, splOdp, "", "", "", ""]);
        }
        for (const c of b.powerCores) {
          rows.push([
            b.odp.name, b.odp.odc_name, jalurMasuk, splOdp,
            c.core, warnaCore(c.core, b.odp.cable_type), STATUS[c.status]?.label ?? c.status, c.destination ?? "",
          ]);
        }
      }
      return {
        judul: "Laporan Power ODP",
        slug: "laporan-power-odp",
        head: ["ODP", "Induk ODC", "Jalur Masuk (dari ODC)", "Splitter di ODP", "Core Power", "Warna", "Status", "Tujuan"],
        rows,
      };
    }
    return {
      judul: "Laporan Rekap Core",
      slug: "laporan-core",
      head: ["Sumber", "Link", "Uplink", "Kabel", "Core", "Warna", "Status", "Tujuan", "Catatan"],
      rows: rekapFiltered.map((r) => [
        r.source === "olt_to_odc" ? "OLT → ODC" : "ODC → ODP",
        r.link_name ?? "", r.uplink_name ?? "",
        getCableInfo(r.cable_type)?.label ?? r.cable_type ?? "",
        r.core, warnaCore(r.core, r.cable_type),
        STATUS[r.status]?.label ?? r.status, r.destination ?? "", r.notes ?? "",
      ]),
    };
  }

  function exportCsv() {
    try {
      const d = dataEkspor();
      downloadCsv(d.slug, d.head, d.rows);
      toast("CSV dibuat — cek folder unduhan. Bila tidak muncul, buka preview di tab browser terpisah.");
    } catch (e) {
      toast(`Gagal membuat CSV: ${e.message}`, "error");
    }
  }

  // PDF: judul + tanggal + keterangan filter, lalu tabel data yang sama dengan CSV
  function bikinPdf() {
    const d = dataEkspor();
    const createdAt = new Date();
    if (tab === "interface") return { doc: createInterfaceReportPdf(interfaceItems, { filterDescription: interfaceFilterDescription, generatedAt: createdAt }), slug: d.slug, createdAt };
    const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
    const tanggal = createdAt.toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" });
    const odcAktif = filterOdc === "all" ? "Semua ODC" : odcs.find((x) => x.id === Number(filterOdc))?.name ?? "";

    doc.setFontSize(14);
    doc.text(d.judul, 14, 14);
    doc.setFontSize(9);
    doc.setTextColor(110);
    const keterangan = [
      `Dicetak: ${tanggal}`,
      ...(tab === "rekap" ? [
        `Segmen: ${source === "all" ? "Semua" : source === "olt_to_odc" ? "OLT -> ODC" : "ODC -> ODP"}`,
        `Status: ${status === "all" ? "Semua" : STATUS[status]?.label || status}`,
      ] : [`Filter: ${odcAktif}`, reportDevice ? `Pilihan: ${reportDevice.kind.toUpperCase()} ${reportDevice.name} (Rekaman ID ${reportDevice.id})` : q.trim() ? `Pencarian: "${q.trim()}"` : null]),
      `${d.rows.length} baris`,
    ].filter(Boolean).join("  ·  ");
    const lines = doc.splitTextToSize(pdfReportText(keterangan), doc.internal.pageSize.getWidth() - 28);
    doc.text(lines, 14, 20);
    doc.setTextColor(0);

    autoTable(doc, {
      head: [d.head.map(pdfReportText)],
      body: d.rows.map((r) => r.map(pdfReportText)),
      startY: 23 + lines.length * 4,
      styles: { fontSize: 7.5, cellPadding: 1.6, overflow: "linebreak" },
      headStyles: { fillColor: [16, 98, 134], textColor: 255 },
      alternateRowStyles: { fillColor: [244, 248, 250] },
      margin: { left: 14, right: 14 },
      didDrawPage: () => {
        doc.setFontSize(8);
        doc.setTextColor(140);
        doc.text(
          `FiberOps — ${d.judul} · hal. ${doc.internal.getNumberOfPages()}`,
          14,
          doc.internal.pageSize.getHeight() - 6,
        );
        doc.setTextColor(0);
      },
    });
    return { doc, slug: d.slug, createdAt };
  }

  function bukaPratinjau(unduhDulu) {
    try {
      const { doc, slug, createdAt } = bikinPdf();
      const nama = `${slug}-${reportDate(createdAt)}.pdf`;
      if (unduhDulu) doc.save(nama);
      setPdfView({
        url: URL.createObjectURL(doc.output("blob")),
        bytes: doc.output("arraybuffer"),
        nama,
      });
      if (unduhDulu) toast("PDF dibuat — bila unduhan tidak mulai otomatis, simpan lewat tombol Unduh di pratinjau.");
    } catch (e) {
      toast(`Gagal membuat PDF: ${e.message}`, "error");
    }
  }

  const unduhPdf = () => bukaPratinjau(true);
  const lihatPdf = () => bukaPratinjau(false);

  function tutupPdf() {
    setPdfView(null);
  }

  const adaEkspor = !loading && !error && (tab === "interface" ? interfaceItems.length > 0 : tab === "odc" ? barisAlur.length > 0 : tab === "odp" ? barisOdp.length > 0 : rekapFiltered.length > 0);

  return (
    <div>
      <PageHeader title="Laporan" desc="Laporan per interface OLT sampai ODP, alur core ODC, dan rekap core. Ekspor mengikuti filter aktif.">
        <div className="flex flex-wrap gap-2">
          <button className="btn" onClick={load} disabled={loading} title="Muat ulang data laporan"><RefreshCw size={15} /> Muat ulang</button>
          <button className="btn" onClick={lihatPdf} disabled={!adaEkspor} title="Pratinjau PDF sesuai filter aktif">
            <Eye size={15} /> Lihat PDF
          </button>
          <button className="btn btn-primary" onClick={unduhPdf} disabled={!adaEkspor}>
            <FileText size={15} /> Unduh PDF
          </button>
          <button className="btn" onClick={exportCsv} disabled={!adaEkspor}>
            <Download size={15} /> CSV
          </button>
        </div>
      </PageHeader>

      {/* Tab */}
      <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Jenis laporan">
        {TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              role="tab"
              id={`laporan-tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls="laporan-hasil"
              className={`btn ${tab === t.id ? "btn-primary" : ""}`}
              onClick={() => { setInterfacePick(null); setDetailPick(null); setTab(t.id); }}
            >
              <Icon size={14} /> {t.label}
            </button>
          );
        })}
      </div>

      {/* Filter */}
      <Card className="mb-4 flex flex-wrap items-center gap-3">
        {tab === "interface" && (
          <>
            <Field label="OLT sumber" className="w-full sm:w-auto">
              <select className="input w-full sm:w-56" aria-label="OLT laporan interface" value={filterOlt} disabled={loading} onChange={(e) => { setFilterOlt(e.target.value); setFilterInterface("all"); }}>
                <option value="all">Semua OLT</option>
                {invalidOlt && <option value={filterOlt}>OLT sudah tidak tersedia</option>}
                {olts.map((o) => <option key={o.id} value={o.id}>{o.name} — {o.olt_type}</option>)}
              </select>
            </Field>
            <Field label="Interface / sumber" className="w-full sm:w-auto">
              <select className="input w-full sm:w-80" aria-label="Interface laporan" value={filterInterface} disabled={loading} onChange={(e) => setFilterInterface(e.target.value)}>
                <option value="all">Semua interface + belum dipetakan</option>
                <option value="unmapped">Belum dipetakan / perlu diperiksa</option>
                {invalidInterface && <option value={filterInterface}>Interface sudah tidak tersedia</option>}
                {interfaceOptions.map((i) => <option key={i.port.id} value={i.port.id}>{i.olt?.name || i.port.olt_name} / {interfaceLabel(i.port)}</option>)}
              </select>
            </Field>
            <DeviceSearch label="Pencarian" value={interfaceQuery} items={interfaceResults} disabled={loading || !!error || !!pdfView} onChange={changeInterfaceQuery} onSelect={chooseInterfaceResult} placeholder="Cari interface, ODC, ODP, core, lokasi…" className="w-full sm:w-72" heading="Pilih ODC/ODP untuk melihat interface yang memuat ID tersebut" emptyText="Tidak ada saran ODC/ODP untuk kata ini. Laporan di bawah tetap mengikuti pencarian teks." />
            {(filterOlt !== "all" || filterInterface !== "all" || interfaceQuery) && <button className="btn self-end" onClick={() => { setFilterOlt("all"); setFilterInterface("all"); changeInterfaceQuery(""); }}>Reset filter</button>}
          </>
        )}
        {(tab === "odc" || tab === "odp") && (
          <>
            <Field label="ODC">
              <select className="input w-56" value={filterOdc} onChange={(e) => setFilterOdc(e.target.value)}>
                <option value="all">Semua ODC</option>
                {odcs.map((d) => <option key={d.id} value={d.id}>{d.name} — {d.olt_name}</option>)}
              </select>
            </Field>
            <DeviceSearch
              label="Pencarian"
              value={q}
              items={reportResults}
              disabled={loading || !!error || !!pdfView}
              emptyText="Tidak ada saran ODC/ODP untuk kata ini. Laporan di bawah tetap mengikuti pencarian teks."
              onChange={changeReportQuery}
              onSelect={chooseReportResult}
              placeholder={tab === "odc" ? "Cari ODC, core, warna, splitter, tujuan…" : "Cari ODP, core, warna, splitter…"}
              className="w-full sm:w-72"
            />
          </>
        )}
        {tab === "rekap" && (
          <>
            <Field label="Segmen">
              <select className="input w-48" value={source} onChange={(e) => setSource(e.target.value)}>
                <option value="all">Semua</option>
                <option value="olt_to_odc">OLT → ODC</option>
                <option value="odc_to_odp">ODC → ODP</option>
              </select>
            </Field>
            <Field label="Status">
              <select className="input w-40" value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="all">Semua</option>
                {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
            </Field>
          </>
        )}
        <div className="ml-auto text-sm text-mut">
          {loading ? "Memuat…" : error ? "Data belum tersedia" : tab === "interface" ? `${interfaceSummary.rows} baris rincian` : tab === "odc" ? `${barisAlur.length} jalur` : tab === "odp" ? `${barisOdp.length} ODP` : `${rekapFiltered.length} baris`}
        </div>
      </Card>

      <div ref={resultsRef} id="laporan-hasil" role="tabpanel" tabIndex={-1} className="scroll-mt-16 focus:outline-none" aria-labelledby={`laporan-tab-${tab}`} aria-busy={loading} data-search-device={(tab === "interface" ? interfaceDevice : reportDevice)?.key || ""}>
      {(tab === "interface" ? interfaceDevice : reportDevice) && <p className="mb-3 text-xs text-mut">Pilihan: <strong className="text-ink">{(tab === "interface" ? interfaceDevice : reportDevice).kind.toUpperCase()} · {(tab === "interface" ? interfaceDevice : reportDevice).name}</strong>{tab === "interface" ? " · seluruh jalur interface yang memuatnya tetap ditampilkan." : tab === "odp" && reportDevice.kind === "odc" ? " · filter ODC induk inventaris, bukan bukti sumber fisik." : " · hasil dan ekspor memakai ID perangkat terpilih."}</p>}
      {loading && <Card><p role="status" className="text-sm text-mut">Memuat data laporan…</p></Card>}
      {error && (
        <Card className="mb-4">
          <div className="text-sm text-red-300" role="alert">Data laporan tidak dapat dimuat: {error}. Ekspor dinonaktifkan agar tidak memakai data yang tidak lengkap. Coba Muat ulang.</div>
        </Card>
      )}
      {tab === "interface" && !loading && !error && (
        <>
          {(invalidOlt || invalidInterface) && <Card className="mb-4"><p role="alert" className="text-sm text-amber-300">Pilihan OLT/interface sudah tidak tersedia. Atur ulang filter untuk memilih sumber yang masih tercatat.</p></Card>}
          <InterfaceReport items={interfaceItems} summary={interfaceSummary} unconnectedCount={unconnectedCount} expandAll={!!interfaceDevice} selectionRevision={interfacePick} />
        </>
      )}

      {/* ---------- Tab 1: Alur Core ODC ---------- */}
      {tab === "odc" && !loading && !error && (
        <Card className="overflow-x-auto p-0">
          {barisAlur.length === 0 ? (
            <div className="p-6"><Empty text="Belum ada jalur core terdata. Isi input core splitter / sambungan kabel langsung di menu Mapping." /></div>
          ) : (
            <table className="w-full">
              <thead className="border-b border-line">
                <tr>
                  <th className="th">ODC</th>
                  <th className="th">Interface sumber (OLT)</th>
                  <th className="th">Core</th>
                  <th className="th">Jalur Splitter</th>
                  <th className="th">Tujuan</th>
                </tr>
              </thead>
              <tbody>
                {barisAlur.map((b) => (
                  <tr key={b.key} data-report-odc={b.odc.id} data-report-odp={b.odpId} className="border-b border-line-soft last:border-0">
                    <td className="td font-medium">{b.odc.name}</td>
                    <td className="td text-mut">{b.sumber}</td>
                    <td className="td">{b.core == null ? <span className="text-xs text-amber-300">Core belum diisi</span> : <CoreChip core={b.core} cableType={b.odc.cable_type} small />}</td>
                    <td className="td text-mut">{b.jalur}</td>
                    <td className="td">{b.tujuan}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {/* ---------- Tab 2: Power ODP ---------- */}
      {tab === "odp" && !loading && !error && (
        <div className="space-y-3">
          {barisOdp.length === 0 && <Card><Empty text="Belum ada ODP." /></Card>}
          {barisOdp.map((b) => {
            const cableOdc = odcs.find((d) => d.id === b.odp.odc_id)?.cable_type;
            return (
              <Card key={b.odp.id}>
                <div className="flex flex-wrap items-center gap-2" data-power-odp={b.odp.id}>
                  <span className="font-semibold">{b.odp.name}</span>
                  <Badge cls="bg-slate-500/15 text-slate-300">Induk: {b.odp.odc_name}</Badge>
                  <Badge cls="bg-amber-500/15 text-amber-300">{getCableInfo(b.odp.cable_type)?.label ?? b.odp.cable_type}</Badge>
                  {b.splDalam.map((s) => (
                    <Badge key={s.id} cls="bg-violet-500/15 text-violet-300">{s.name} ({s.ratio})</Badge>
                  ))}
                  <span className="text-xs text-mut">{b.odp.location || ""}</span>
                </div>

                {/* Dari mana corenya datang */}
                <div className="mt-3 text-xs">
                  <div className="mb-1 font-medium text-mut">Jalur masuk (dari ODC):</div>
                  {b.viaSplitter.length === 0 && b.viaLangsung.length === 0 && (
                    <span className="text-mut">belum tersambung</span>
                  )}
                  <div className="space-y-1.5">
                    {b.viaSplitter.map((r, i) => (
                      <div key={`vs-${i}`} className="flex flex-wrap items-center gap-1.5">
                        <CoreChip core={r.core} cableType={r.odc.cable_type} small />
                        <span className="rounded-md border border-violet-500/40 bg-violet-500/10 px-1.5 py-0.5 text-[10px] text-violet-300">
                          via {r.via.join(" → ")}
                        </span>
                      </div>
                    ))}
                    {b.viaLangsung.map((l) => (
                      <div key={`vl-${l.id}`} className="flex flex-wrap items-center gap-1.5">
                        <CoreChip core={l.odc_core} cableType={cableOdc} small />
                        <span className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-300">
                          kabel langsung → core ODP {l.odp_core}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Core power milik ODP sendiri */}
                <div className="mt-3 text-xs">
                  <div className="mb-1 font-medium text-mut">Core power ODP:</div>
                  {b.powerCores.length === 0 && <span className="text-mut">belum dicatat</span>}
                  <div className="flex flex-wrap gap-1.5">
                    {b.powerCores.map((c) => (
                      <span key={c.id} className="flex items-center gap-1">
                        <CoreChip core={c.core} cableType={b.odp.cable_type} small />
                        <Badge cls={STATUS[c.status]?.cls ?? ""}>{STATUS[c.status]?.label ?? c.status}</Badge>
                        {c.destination && <span className="text-mut">→ {c.destination}</span>}
                      </span>
                    ))}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* ---------- Tab 3: Rekap Core ---------- */}
      {tab === "rekap" && !loading && !error && (
        <Card className="overflow-x-auto p-0">
          {!rekap ? (
            <div className="p-6 text-sm text-mut">Memuat…</div>
          ) : rekapFiltered.length === 0 ? (
            <div className="p-6"><Empty text="Tidak ada data sesuai filter." /></div>
          ) : (
            <table className="w-full">
              <thead className="border-b border-line">
                <tr>
                  <th className="th">Segmen</th>
                  <th className="th">Link</th>
                  <th className="th">Uplink</th>
                  <th className="th">Kabel</th>
                  <th className="th">Core</th>
                  <th className="th">Status</th>
                  <th className="th">Tujuan</th>
                </tr>
              </thead>
              <tbody>
                {rekapFiltered.map((r) => (
                  <tr key={r.id} className="border-b border-line-soft last:border-0">
                    <td className="td text-mut">{r.source === "olt_to_odc" ? "OLT → ODC" : "ODC → ODP"}</td>
                    <td className="td font-medium">{r.link_name ?? "-"}</td>
                    <td className="td text-mut">{r.uplink_name ?? "-"}</td>
                    <td className="td text-mut">{getCableInfo(r.cable_type)?.label ?? "-"}</td>
                    <td className="td"><CoreChip core={r.core} cableType={r.cable_type} small /></td>
                    <td className="td"><Badge cls={STATUS[r.status].cls}>{STATUS[r.status].label}</Badge></td>
                    <td className="td text-mut">{r.destination || "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      </div>

      {/* ---------- Pratinjau PDF dalam aplikasi ---------- */}
      {pdfView && (
        <div className="modal-overlay fixed inset-0 z-50 flex items-center justify-center p-4" onMouseDown={tutupPdf}>
          <div
            className="card flex h-[90vh] w-full max-w-5xl flex-col p-4"
            role="dialog" aria-modal="true" aria-labelledby="laporan-pdf-title"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <FileText size={16} className="text-acc" />
              <h2 id="laporan-pdf-title" className="break-all text-sm font-semibold">{pdfView.nama}</h2>
              <div className="ml-auto flex flex-wrap gap-2">
                <a className="btn" href={pdfView.url} download={pdfView.nama}>
                  <Download size={14} /> Unduh
                </a>
                <a className="btn" href={pdfView.url} target="_blank" rel="noreferrer">
                  <ExternalLink size={14} /> Tab Baru
                </a>
                <button className="btn" onClick={tutupPdf} aria-label="Tutup pratinjau">
                  <X size={14} /> Tutup
                </button>
              </div>
            </div>
            <PratinjauPdf bytes={pdfView.bytes} />
          </div>
        </div>
      )}

      <Toast toast={toastState} />
    </div>
  );
}
