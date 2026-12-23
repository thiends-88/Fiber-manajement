import {
  Component,
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { Download, LocateFixed, MapPin, Pencil, RefreshCw, RotateCcw } from "lucide-react";
import { api, getSessionVersion } from "../lib/api.js";
import { useAuth } from "../lib/auth.jsx";
import { coordinateForm, coordinateText } from "../lib/coordinates.js";
import {
  buildNetworkMap,
  filterNetworkMap,
  MAP_TYPES,
  MAP_NOTICE,
} from "../lib/network-map.js";
import CoordinateFields from "../components/CoordinateFields.jsx";
import MapDeviceSearch from "../components/MapDeviceSearch.jsx";
import { validateMapSnapshot } from "../lib/map-snapshot.js";
import CableRoutesPanel, {
  ImportedRouteDetail,
} from "../components/CableRoutesPanel.jsx";
import { useCableRoutes } from "../lib/use-cable-routes.jsx";
import {
  Card,
  Field,
  Modal,
  PageHeader,
  Toast,
  useToast,
} from "../components/ui.jsx";
import "../map.css";

const Canvas = lazy(() => import("../components/NetworkMapCanvas.jsx"));
const OdpConnectionDetail = lazy(() => import("../components/OdpConnectionDetail.jsx"));
const OdpMapPopup = lazy(() => import("../components/OdpMapPopup.jsx"));
const EMPTY_FILTERS = { oltId: "", odcId: "", kind: "", query: "" };
class MapBoundary extends Component {
  state = { error: false };
  static getDerivedStateFromError() {
    return { error: true };
  }
  render() {
    return this.state.error ? (
      <Card>
        <p role="alert">
          {this.props.message || "Kanvas peta belum dapat dimuat. Daftar titik dan ekspor KMZ tetap tersedia."}
        </p>
        <button className="btn mt-3" onClick={() => window.location.reload()}>
          Muat ulang halaman
        </button>
      </Card>
    ) : (
      this.props.children
    );
  }
}
function DeviceList({ nodes, name, onSelect, onShowDetail, onEdit, canWrite }) {
  const [page, setPage] = useState(0),
    size = 50;
  useEffect(() => setPage(0), [nodes]);
  const last = Math.max(0, Math.ceil(nodes.length / size) - 1),
    current = Math.min(page, last);
  if (!nodes.length)
    return (
      <p className="py-3 text-xs text-mut">
        Tidak ada perangkat pada daftar ini.
      </p>
    );
  return (
    <>
      <ul className="divide-y divide-line">
        {nodes.slice(current * size, (current + 1) * size).map((node) => (
          <li
            key={node.key}
            className="flex flex-wrap items-center justify-between gap-3 py-3"
            data-device-key={node.key}
          >
            <div className="min-w-0 flex-1 basis-48">
              <button
                className="break-words text-left text-sm font-semibold text-acc hover:underline"
                onClick={() => onSelect(node.key, true)}
              >
                {node.name}
              </button>
              <p className="break-words text-xs text-mut">
                {MAP_TYPES[node.kind].label} ·{" "}
                {node.coordinates.status === "valid"
                  ? coordinateText(node.coordinates)
                  : node.coordinates.reason}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                className="btn text-xs"
                onClick={() => onShowDetail(node.key)}
                aria-label={`Detail ${MAP_TYPES[node.kind].label} #${node.id}`}
              >
                Detail
              </button>
              {canWrite && (
                <button
                  className="btn text-xs"
                  onClick={() => onEdit(node)}
                  aria-label={`Atur koordinat ${MAP_TYPES[node.kind].label} #${node.id}`}
                >
                  <Pencil size={12} /> GPS
                </button>
              )}
              <Link className="btn text-xs" to={node.link}>
                Buka {MAP_TYPES[node.kind].label}
              </Link>
            </div>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-mut">
        <span>
          {current * size + 1}–{Math.min((current + 1) * size, nodes.length)}{" "}
          dari {nodes.length} perangkat
        </span>
        {last > 0 && (
          <div className="flex gap-2">
            <button
              className="btn text-xs"
              disabled={!current}
              aria-label={`Halaman sebelumnya ${name}`}
              onClick={() => setPage(current - 1)}
            >
              Sebelumnya
            </button>
            <button
              className="btn text-xs"
              disabled={current === last}
              aria-label={`Halaman berikutnya ${name}`}
              onClick={() => setPage(current + 1)}
            >
              Berikutnya
            </button>
          </div>
        )}
      </div>
    </>
  );
}
function Detail({ node, model, onEdit, onSelect, onShowDetail, canWrite, sectionRef }) {
  if (!node)
    return (
      <Card>
        <h2 className="mb-2 text-sm font-semibold">Detail perangkat</h2>
        <p className="text-xs text-mut">
          Klik ikon/grup pada peta atau tombol Detail pada daftar. Perangkat
          yang belum dipetakan sumbernya tetap tampil jika memiliki koordinat
          valid.
        </p>
      </Card>
    );
  const edges = model.connections.filter(
    (e) => e.from.key === node.key || e.to.key === node.key,
  );
  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      className="scroll-mt-16 min-w-0"
      data-selected-device={node.key}
      aria-label="Detail perangkat terpilih"
    >
      <Card className="space-y-3 break-words">
        <div>
          <p className="text-xs text-mut">{MAP_TYPES[node.kind].label}</p>
          <h2 className="font-semibold">{node.name}</h2>
        </div>
        <dl className="space-y-2 text-xs">
          <div>
            <dt className="text-mut">Koordinat WGS84 (latitude, longitude)</dt>
            <dd>
              {node.coordinates.status === "valid"
                ? coordinateText(node.coordinates)
                : node.coordinates.reason}
            </dd>
          </div>
          {node.coordinates.status === "valid" && (
            <div>
              <dt className="text-mut">Sumber koordinat</dt>
              <dd>
                {node.coordinates.source === "manual"
                  ? "GPS terpisah"
                  : "Dibaca dari Lokasi lama"}
              </dd>
            </div>
          )}
          <div>
            <dt className="text-mut">Lokasi / alamat asli</dt>
            <dd className="whitespace-pre-wrap">
              {node.location || "Belum diisi"}
            </dd>
          </div>
          <div>
            <dt className="text-mut">
              OLT induk inventaris (bukan bukti sumber)
            </dt>
            <dd>{node.oltName}</dd>
          </div>
          {node.odcName && (
            <div>
              <dt className="text-mut">ODC induk inventaris</dt>
              <dd>{node.odcName}</dd>
            </div>
          )}
          {node.notes && (
            <div>
              <dt className="text-mut">Catatan</dt>
              <dd className="whitespace-pre-wrap">{node.notes}</dd>
            </div>
          )}
        </dl>
        {node.kind === "odp" && (
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
            <p className="mb-2 text-xs text-mut">Lihat asal interface OLT, jalur ODC/splitter, core masuk dan core power ODP yang tercatat.</p>
            <button className="btn text-xs" onClick={() => onShowDetail(node.key)}>
              Lihat detail sambungan ODP
            </button>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            className="btn text-xs"
            disabled={node.coordinates.status !== "valid"}
            onClick={() => onSelect(node.key)}
          >
            <LocateFixed size={13} /> Fokus titik
          </button>
          {canWrite && (
            <button className="btn text-xs" onClick={() => onEdit(node)}>
              <Pencil size={12} /> Atur GPS
            </button>
          )}
          <Link className="btn text-xs" to={node.link}>
            Buka {MAP_TYPES[node.kind].label}
          </Link>
        </div>
        <div className="border-t border-line pt-3 text-xs">
          <h3 className="mb-2 font-semibold">
            Hubungan antarlokasi tercatat ({edges.length})
          </h3>
          {!edges.length && (
            <p className="text-mut">
              Belum ada koneksi antarlokasi tercatat. Sumber fisik tidak ditebak
              dari induk inventaris.
            </p>
          )}
          {edges.map((edge) => (
            <details
              key={edge.key}
              className="mb-2 rounded-lg border border-line p-2"
            >
              <summary className="cursor-pointer">
                {edge.from.name} → {edge.to.name}
                {edge.review ? " · cek receiver" : ""}
              </summary>
              <ul className="mt-2 list-inside list-disc space-y-1 text-mut">
                {edge.evidence.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
              {!edge.drawable && (
                <p className="mt-2 text-amber-400">
                  GPS salah satu perangkat belum lengkap. Hubungan tercatat
                  tetap dapat ditelusuri di Mapping Core / Alur Core.
                </p>
              )}
            </details>
          ))}
          <p className="mt-3 text-mut">
            {MAP_NOTICE} Buka{" "}
            <Link className="text-acc underline" to="/">
              Alur Core
            </Link>{" "}
            /{" "}
            <Link className="text-acc underline" to="/mapping">
              Mapping Core
            </Link>
            .
          </p>
        </div>
      </Card>
    </section>
  );
}

export default function Peta({ MapCanvasComponent = Canvas }) {
  const { user } = useAuth(),
    canWrite = user?.role === "admin" || user?.role === "operator";
  const [data, setData] = useState(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [loadedAt, setLoadedAt] = useState(null);
  const [filters, setFilters] = useState(EMPTY_FILTERS),
    [basemap, setBasemap] = useState(true);
  const cable = useCableRoutes();
  const [routeFocus, setRouteFocus] = useState(null),
    [selectedRouteId, setSelectedRouteId] = useState(null);
  const selectedRoute = cable.visibleRoutes.find(
    (route) => route.id === selectedRouteId,
  );
  const [selected, setSelected] = useState(null),
    [focus, setFocus] = useState(null),
    [fitRevision, setFitRevision] = useState(0);
  const [detailKey, setDetailKey] = useState(null);
  const [odpPopup, setOdpPopup] = useState(null);
  const onOdpPopupChange = useCallback((next, closedContainer) => {
    setOdpPopup(current => next || (current?.container === closedContainer ? null : current));
  }, []);
  const [edit, setEdit] = useState(null),
    [gpsForm, setGpsForm] = useState({}),
    [saving, setSaving] = useState(false),
    [exporting, setExporting] = useState(false);
  const [toastState, setToastState] = useState(null),
    toast = useToast(setToastState);
  const mapSection = useRef(null), detailSection = useRef(null), fullPageMissing = useRef(null);
  const mounted = useRef(true),
    generation = useRef(0),
    saveBusy = useRef(false),
    exportBusy = useRef(false),
    exportAbort = useRef(null);
  const load = useCallback(async () => {
    if (!mounted.current) return false;
    const request = ++generation.current;
    setLoading(true);
    setError("");
    setData(null);
    setLoadedAt(null);
    setOdpPopup(null);
    try {
      const snapshot = validateMapSnapshot(await api("/api/map-data"));
      if (!mounted.current || request !== generation.current) return false;
      setData(snapshot);
      setLoadedAt(new Date().toISOString());
      return true;
    } catch (e) {
      if (mounted.current && request === generation.current)
        setError(e.message);
      return false;
    } finally {
      if (mounted.current && request === generation.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    load();
    return () => {
      mounted.current = false;
      generation.current++;
      exportAbort.current?.abort();
    };
  }, [load]);
  const model = useMemo(() => buildNetworkMap(data || {}), [data]);
  const full = useMemo(() => filterNetworkMap(model), [model]);
  const view = useMemo(
    () => filterNetworkMap(model, filters),
    [model, filters],
  );
  const hasFilters = Object.values(filters).some((value) =>
    String(value).trim(),
  );
  useEffect(() => {
    if (
      data &&
      !loading &&
      selected &&
      !view.nodes.some((n) => n.key === selected)
    ) {
      setSelected(null);
      setFocus(null);
      setDetailKey(null);
    }
  }, [view, selected, data, loading]);
  const select = useCallback((key, reveal = false, options = {}) => {
    setSelectedRouteId(null);
    setSelected(key);
    setFocus({ key, revision: Date.now(), ...options });
    if (reveal)
      mapSection.current?.scrollIntoView?.({
        block: "start",
        behavior: "auto",
      });
  }, []);
  useEffect(() => {
    if (!focus?.fromSearch) return;
    const node = model.byKey.get(focus.key);
    if (!node) return;
    const frame = requestAnimationFrame(() => {
      // Periksa mode saat frame berjalan, juga jika layar penuh baru dibuka
      // setelah memilih dari kolom biasa. Fokus tidak boleh bocor ke sidebar.
      const shell = mapSection.current?.querySelector('[data-map-fullpage="true"]');
      if (shell) {
        const target = node.coordinates.status === "valid" ? shell.querySelector(".network-map-canvas") : fullPageMissing.current;
        target?.focus?.({ preventScroll: true });
        return;
      }
      if (focus.fromFullscreenSearch) return; // Mode sudah ditutup sebelum frame.
      const section = node.coordinates.status === "valid" ? mapSection.current : detailSection.current;
      section?.scrollIntoView?.({ block: "start", behavior: "auto" });
      // Ponsel menutup keyboard; pembaca layar langsung berada di hasil pilihan.
      const target = node.coordinates.status === "valid"
        ? section?.querySelector(".network-map-canvas") || section
        : section;
      target?.focus?.({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [focus, model]);
  function showDetail(key) {
    if (edit || saveBusy.current) return;
    if (model.byKey.get(key)?.kind === "odp") {
      setSelectedRouteId(null); setSelected(key); setDetailKey(key);
    } else {
      select(key);
      mapSection.current?.scrollIntoView?.({ block: "start", behavior: "auto" });
    }
  }
  const detailNode = model.byKey.get(detailKey);
  function editGps(node) {
    if (!canWrite || saveBusy.current) return;
    setEdit(node);
    setGpsForm({ ...coordinateForm(node.record), location: node.location });
  }
  async function saveGps(event) {
    event.preventDefault();
    if (!edit || !canWrite || saveBusy.current) return;
    saveBusy.current = true;
    setSaving(true);
    try {
      await api(`/api/${edit.kind}s/${edit.id}`, {
        method: "PATCH",
        body: {
          coordinate_mode: gpsForm.coordinate_mode,
          latitude: gpsForm.latitude,
          longitude: gpsForm.longitude,
        },
      });
      if (!mounted.current) return;
      setEdit(null);
      const refreshed = await load();
      if (mounted.current)
        toast(
          refreshed
            ? "GPS tersimpan; titik dan KMZ telah diperbarui."
            : "GPS tersimpan, tetapi snapshot peta gagal dimuat. Muat ulang sebelum ekspor.",
          refreshed ? "success" : "error",
        );
    } catch (e) {
      if (mounted.current) toast(e.message, "error");
    } finally {
      saveBusy.current = false;
      if (mounted.current) setSaving(false);
    }
  }
  function focusRoutes(bounds) {
    setRouteFocus({ bounds, revision: Date.now() });
    mapSection.current?.scrollIntoView?.({
      behavior: "smooth",
      block: "start",
    });
  }
  function selectRoute(route) {
    setSelected(null);
    setFocus(null);
    setSelectedRouteId(route.id);
    focusRoutes(route.bounds);
  }
  async function exportMap(filtered) {
    const snapshot = filtered ? view : full;
    if (
      !data ||
      loading ||
      error ||
      (!snapshot.points.length &&
        !(filtered ? cable.visibleImports.length : cable.imports?.length)) ||
      cable.loading ||
      cable.error ||
      cable.mutating ||
      exportBusy.current ||
      saveBusy.current
    )
      return;
    exportBusy.current = true;
    exportAbort.current = new AbortController();
    setExporting(true);
    const session = getSessionVersion(),
      isCurrent = () => mounted.current && session === getSessionVersion();
    try {
      const importedRoutes = await cable.ensureExport(filtered);
      const { downloadKmz } = await import("../lib/kmz-download.js");
      if (!isCurrent()) return;
      const scope = filtered
        ? `terfilter · OLT induk: ${filters.oltId ? data.olts.find((o) => String(o.id) === String(filters.oltId))?.name : "semua"}; ODC induk: ${filters.odcId ? data.odcs.find((d) => String(d.id) === String(filters.odcId))?.name : "semua"}; jenis: ${filters.kind || "semua"}; pencarian: ${filters.query || "—"}`
        : "lengkap";
      await downloadKmz(
        snapshot,
        {
          scope,
          exportedAt: loadedAt,
          importedRoutes,
          routesReadAt: cable.loadedAt,
        },
        { isCurrent, signal: exportAbort.current.signal },
      );
      if (isCurrent())
        toast(
          `KMZ ${filtered ? "terfilter" : "lengkap"} dibuat: ${snapshot.points.length} titik, ${importedRoutes.length} segmen jalur. Buka berkas .kmz di Google Earth.`,
        );
    } catch (e) {
      if (isCurrent()) toast(`Ekspor KMZ gagal: ${e.message}`, "error");
    } finally {
      exportBusy.current = false;
      if (mounted.current) setExporting(false);
    }
  }
  const controlsBusy = loading || saving || exporting || cable.mutating;
  function changeSearchQuery(query) {
    // Ketikan baru membatalkan fokus pilihan lama yang masih menunggu frame.
    setFocus(current => current?.fromSearch ? null : current);
    setFilters(current => ({ ...current, query }));
  }
  function resetMapFilters() {
    setFilters(EMPTY_FILTERS); setSelected(null); setFocus(null);
    setFitRevision(value => value + 1);
  }
  function selectSearchResult(key, fromFullscreenSearch = false) {
    // Pilihan berdasarkan ID pada snapshot/filter saat ini, bukan pencocokan nama.
    const node = view.nodes.find(item => item.key === key);
    if (controlsBusy || !node || (fromFullscreenSearch && node.kind !== "odc" && node.kind !== "odp")) return;
    // Nama bebas bisa sama dengan kode jenis lain (mis. ODP bernama "OLT").
    // Jangan sampai pengisian nama otomatis justru menyembunyikan ID terpilih.
    const namedView = filterNetworkMap(model, { ...filters, query: node.name });
    if (namedView.nodes.some(item => item.key === key))
      setFilters(current => ({ ...current, query: node.name }));
    setDetailKey(null);
    select(key, false, { fromSearch: true, fromFullscreenSearch, zoom: 18 });
  }
  const fullPageNodes = useMemo(
    () => view.nodes.filter(node => node.kind === "odc" || node.kind === "odp"),
    [view.nodes],
  );
  const missingSelection = model.byKey.get(selected);
  const fullPageControls = <>
    <div className="network-map-search-row">
      <MapDeviceSearch fullPage value={filters.query} nodes={fullPageNodes} disabled={controlsBusy}
        onChange={changeSearchQuery} onSelect={key => selectSearchResult(key, true)} />
      {hasFilters && <button type="button" className="btn network-map-search-reset" disabled={controlsBusy}
        aria-label="Reset filter peta" title="Tampilkan semua titik dan bersihkan filter peta" onClick={resetMapFilters}><RotateCcw size={16} aria-hidden="true" /></button>}
    </div>
    <p className="network-map-search-help">ODC/ODP · mengikuti filter peta{hasFilters ? " · reset di kanan" : ""}</p>
    {missingSelection && missingSelection.coordinates.status !== "valid" && <div ref={fullPageMissing}
      className="network-map-search-missing" role="status" tabIndex={-1} data-fullpage-missing={missingSelection.key}>
      <strong>{missingSelection.name}</strong>
      <span className="block text-mut">{MAP_TYPES[missingSelection.kind].label}
        {missingSelection.kind === "odp" && missingSelection.odcName ? ` · ODC induk: ${missingSelection.odcName}` : ""}
        {missingSelection.kind === "odc" && missingSelection.oltName ? ` · OLT induk: ${missingSelection.oltName}` : ""}
      </span>
      Belum ada koordinat valid. Titik tidak dibuat. Rincian inventaris tetap tersedia setelah keluar layar penuh.
    </div>}
  </>;
  const routesReady = !cable.loading && !cable.error && !!cable.imports;
  const canFullExport = full.points.length > 0 || cable.totalRoutes > 0;
  const filteredRouteCount = cable.visibleImports.reduce(
    (sum, batch) => sum + batch.route_count,
    0,
  );
  const canFilteredExport =
    (hasFilters || cable.hidden.size > 0) &&
    (view.points.length > 0 || cable.visibleImports.length > 0);
  return (
    <>
      <PageHeader
        title="Peta Jaringan / KMZ"
        desc="Lokasi perangkat dan jalur kabel dari berkas lapangan, dalam satu peta."
      >
        <button
          className="btn text-xs"
          disabled={controlsBusy || !data}
          onClick={resetMapFilters}
        >
          <LocateFixed size={14} /> Tampilkan Semua Titik
        </button>
        <button className="btn text-xs" disabled={controlsBusy} onClick={load}>
          <RefreshCw size={13} className={loading ? "animate-spin" : ""} /> Muat
          ulang peta
        </button>
      </PageHeader>
      <Toast toast={toastState} />
      {loading && (
        <Card>
          <p role="status">Memuat titik perangkat…</p>
        </Card>
      )}
      {error && (
        <Card className="border-red-400/40">
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
          <button className="btn mt-3" onClick={load}>
            Coba lagi
          </button>
        </Card>
      )}
      {data && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            {Object.entries(MAP_TYPES).map(([kind, type]) => (
              <Card key={kind}>
                <div className="flex items-center gap-2 text-xs text-mut">
                  <MapPin size={14} style={{ color: type.color }} />
                  {type.label} · seluruh inventaris
                </div>
                <div className="mt-2 text-2xl font-semibold">
                  {full.points.filter((n) => n.kind === kind).length}
                  <span className="ml-2 text-xs font-normal text-mut">
                    / {model.nodes.filter((n) => n.kind === kind).length}{" "}
                    perangkat memiliki titik
                  </span>
                </div>
              </Card>
            ))}
          </div>
          <Card>
            <fieldset disabled={controlsBusy} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <Field label="OLT induk inventaris">
                  <select
                    className="input"
                    value={filters.oltId}
                    onChange={(e) =>
                      setFilters({
                        ...filters,
                        oltId: e.target.value,
                        odcId: "",
                      })
                    }
                  >
                    <option value="">Semua OLT</option>
                    {data.olts.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="ODC induk inventaris">
                  <select
                    className="input"
                    value={filters.odcId}
                    onChange={(e) =>
                      setFilters({ ...filters, odcId: e.target.value })
                    }
                  >
                    <option value="">Semua ODC</option>
                    {data.odcs
                      .filter(
                        (d) =>
                          !filters.oltId ||
                          String(d.olt_id) === String(filters.oltId),
                      )
                      .map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                  </select>
                </Field>
                <Field label="Jenis perangkat">
                  <select
                    className="input"
                    value={filters.kind}
                    onChange={(e) =>
                      setFilters({ ...filters, kind: e.target.value })
                    }
                  >
                    <option value="">Semua jenis</option>
                    {Object.entries(MAP_TYPES).map(([kind, type]) => (
                      <option key={kind} value={kind}>
                        {type.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <div className="self-end">
                  <MapDeviceSearch
                    value={filters.query}
                    nodes={view.nodes}
                    disabled={controlsBusy}
                    onChange={changeSearchQuery}
                    onSelect={selectSearchResult}
                  />
                </div>
              </div>
              <p className="text-xs text-mut">
                Filter induk mengikuti inventaris, bukan bukti sumber fisik OLT.
                Titik tanpa pemetaan sumber tetap ditampilkan. Jalur kabel hanya
                berasal dari berkas impor, bukan garis hubungan perangkat.
              </p>
              <div className="flex flex-wrap gap-x-6 gap-y-3 text-xs">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={basemap}
                    onChange={(e) => setBasemap(e.target.checked)}
                  />{" "}
                  Tampilkan citra satelit Esri (internet)
                </label>
              </div>
              <p className="text-[11px] text-mut">
                Citra satelit Esri aktif saat peta dibuka; nonaktifkan untuk
                menghemat kuota. Penyedia dapat melihat IP, asal situs dan area
                tampilan, bukan nama perangkat atau data port/core. Peta bisa
                diperbesar sampai level 22; citra yang tersedia diperbesar,
                bukan menambah ketajaman atau akurasi GPS. Titik, jalur impor
                dan KMZ tetap bekerja tanpa citra satelit.
              </p>
            </fieldset>
          </Card>
          <CableRoutesPanel
            state={cable}
            canWrite={canWrite}
            disabled={loading || saving || exporting}
            onFocus={focusRoutes}
            onSelect={selectRoute}
            toast={toast}
          />
          <div
            ref={mapSection}
            tabIndex={-1}
            className="grid scroll-mt-16 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_300px]"
          >
            <div className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-mut">
                <span data-map-summary>
                  {view.points.length} titik valid · {view.missing.length} belum
                  ada koordinat · {cable.visibleRoutes.length} segmen jalur
                  impor
                </span>
                <span>
                  Data dibaca: {new Date(loadedAt).toLocaleString("id-ID")}
                </span>
              </div>
              <MapBoundary>
                <Suspense
                  fallback={
                    <Card>
                      <p role="status">Memuat komponen peta…</p>
                    </Card>
                  }
                >
                  <MapCanvasComponent
                    points={view.points}
                    routes={cable.visibleRoutes}
                    routeFocus={routeFocus}
                    selectedRouteId={selectedRouteId}
                    onSelectRoute={selectRoute}
                    focus={focus}
                    fitRevision={fitRevision}
                    basemap={basemap}
                    onSelect={select}
                    onShowDetail={showDetail}
                    onOdpPopupChange={onOdpPopupChange}
                    fullPageControls={fullPageControls}
                  />
                </Suspense>
              </MapBoundary>
              <div className="flex flex-wrap gap-4 text-xs text-mut">
                {Object.entries(MAP_TYPES).map(([kind, type]) => (
                  <span key={kind} className="flex items-center gap-1">
                    <span
                      style={{ background: type.color }}
                      className={`inline-block h-3 w-3 ${kind === "olt" ? "rounded-full" : kind === "odc" ? "rounded-sm" : "rotate-45"}`}
                    />
                    {type.label}
                  </span>
                ))}
                <span className="flex items-center gap-2">
                  <span className="h-0.5 w-7 rounded bg-emerald-400" /> Jalur
                  impor = garis utuh berwarna
                </span>
                <span>
                  Nama tampil di samping ikon. Angka pada grup = jumlah
                  perangkat; klik/perbesar untuk memisahkan ikon yang berdempet.
                </span>
              </div>
              <p className="text-xs text-mut">
                Jalur impor mengikuti bentuk berkas Anda. Titik perangkat tetap
                dari inventaris; kedekatan/cabang garis tidak otomatis berarti
                tersambung.
              </p>
            </div>
            {selectedRoute ? (
              <ImportedRouteDetail
                route={selectedRoute}
                onClose={() => setSelectedRouteId(null)}
              />
            ) : (
              <Detail
                sectionRef={detailSection}
                node={model.byKey.get(selected)}
                model={model}
                canWrite={canWrite}
                onEdit={editGps}
                onSelect={select}
                onShowDetail={showDetail}
              />
            )}
          </div>
          <Card>
            <h2 className="mb-2 text-sm font-semibold">
              Unduh KMZ untuk Google Earth
            </h2>
            <p className="mb-3 text-xs text-mut">
              KMZ lengkap selalu memuat seluruh {full.points.length} titik valid
              dan seluruh {cable.totalRoutes} segmen jalur tersimpan, termasuk
              kumpulan yang disembunyikan di peta. Berkas berisi folder OLT,
              ODC, ODP dan Jalur kabel impor dengan ikon lokal. Tidak ada garis
              hubungan perangkat atau citra satelit di dalam KMZ. Perangkat
              tanpa GPS dicatat tanpa geometri, bukan ditempatkan di 0,0.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                className="btn btn-primary"
                disabled={controlsBusy || !routesReady || !canFullExport}
                onClick={() => exportMap(false)}
              >
                <Download size={14} />
                {exporting
                  ? "Menyiapkan KMZ…"
                  : `Unduh KMZ Lengkap (${full.points.length} titik${cable.totalRoutes ? ` + ${cable.totalRoutes} segmen` : ""})`}
              </button>
              <button
                className="btn"
                disabled={controlsBusy || !routesReady || !canFilteredExport}
                onClick={() => exportMap(true)}
              >
                <Download size={14} />{" "}
                {`Unduh KMZ Terfilter (${view.points.length} titik${filteredRouteCount ? ` + ${filteredRouteCount} segmen` : ""})`}
              </button>
            </div>
            <p className="mt-3 text-[11px] text-mut">
              KMZ terfilter: titik yang cocok dengan filter + seluruh jalur pada
              kumpulan yang dicentang (bukan dipotong menurut induk inventaris).
              Jalur belum dimuat/bermasalah tidak diekspor setengah lengkap.
            </p>
            {!full.points.length && !cable.totalRoutes && (
              <p className="mt-2 text-xs text-amber-400">
                Belum ada titik atau jalur untuk diekspor. Isi GPS perangkat
                yang sebenarnya atau impor jalur kabel. Aplikasi tidak
                menambahkan contoh GPS ke inventaris.
              </p>
            )}
            <p className="mt-3 text-[11px] text-mut">
              Ini berkas geografis interaktif, bukan tangkapan layar. Nama,
              lokasi, dan catatan inventaris ikut diekspor: simpan/bagikan KMZ
              sebagai data jaringan privat. Tidak memuat akun, sesi, atau alamat
              IP manajemen OLT.
            </p>
          </Card>
          <Card>
            <h2 className="mb-2 text-sm font-semibold">
              Belum ada koordinat ({view.missing.length})
            </h2>
            <p className="mb-2 text-xs text-mut">
              Termasuk GPS tidak valid atau titik yang sengaja dinonaktifkan.
              Tidak ada geocoding, pertukaran latitude/longitude, atau titik
              default otomatis.
            </p>
            <DeviceList
              nodes={view.missing}
              name="belum ada koordinat"
              onSelect={select}
              onShowDetail={showDetail}
              onEdit={editGps}
              canWrite={canWrite}
            />
          </Card>
          <Card>
            <details>
              <summary className="cursor-pointer text-sm font-semibold">
                Daftar titik valid ({view.points.length})
              </summary>
              <DeviceList
                nodes={view.points}
                name="titik valid"
                onSelect={select}
                onShowDetail={showDetail}
                onEdit={editGps}
                canWrite={canWrite}
              />
            </details>
          </Card>
          {(model.issues.length > 0 ||
            model.connections.some((e) => e.review)) && (
            <Card>
              <details>
                <summary className="cursor-pointer text-sm font-semibold text-amber-400">
                  Catatan pemeriksaan sambungan · seluruh inventaris
                </summary>
                <p className="mt-2 text-xs text-mut">
                  Receiver perlu verifikasi:{" "}
                  {model.connections.filter((e) => e.review).length} koneksi
                  kabinet. Gunakan Mapping Core untuk memverifikasi. Bukti
                  sumber yang konflik/tidak lengkap tidak diganti dengan
                  tebakan.
                </p>
                <ul className="mt-2 list-inside list-disc space-y-1 text-xs text-mut">
                  {model.issues.map((item, i) => (
                    <li key={i}>{item}</li>
                  ))}
                </ul>
              </details>
            </Card>
          )}
        </div>
      )}
      {odpPopup && createPortal(
        <MapBoundary message="Popup sambungan belum dapat dimuat. Muat ulang halaman untuk mencoba lagi.">
          <Suspense fallback={<><strong>{odpPopup.node.name}</strong><p role="status">Memuat sambungan…</p></>}>
            <OdpMapPopup key={odpPopup.node.id} node={odpPopup.node} onResize={odpPopup.onResize} />
          </Suspense>
        </MapBoundary>, odpPopup.container,
      )}
      <Modal open={!!detailNode} wide title="Detail sambungan ODP" onClose={() => setDetailKey(null)}>
        {detailNode && <MapBoundary key={detailNode.id} message="Panel sambungan ODP belum dapat dimuat. Periksa koneksi lalu muat ulang halaman.">
          <Suspense fallback={<p role="status">Memuat panel sambungan ODP…</p>}>
            <OdpConnectionDetail key={detailNode.id} odpId={detailNode.id} />
          </Suspense>
        </MapBoundary>}
      </Modal>
      <Modal
        open={!!edit}
        busy={saving}
        title={`Atur GPS · ${edit?.name || "perangkat"}`}
        onClose={() => {
          if (!saveBusy.current) setEdit(null);
        }}
      >
        <form onSubmit={saveGps} className="space-y-3">
          <p className="text-xs text-mut">
            Hanya mengubah GPS {edit && edit.name}; nama, alamat, induk, dan
            sambungan tidak ditulis ulang.
          </p>
          {edit && <CoordinateFields form={gpsForm} onChange={setGpsForm} />}
          <button className="btn btn-primary w-full" disabled={saving}>
            {saving ? "Menyimpan…" : "Simpan GPS"}
          </button>
        </form>
      </Modal>
    </>
  );
}
