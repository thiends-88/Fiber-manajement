import CoordinateFields from "../components/CoordinateFields.jsx";
import { coordinateForm } from "../lib/coordinates.js";
import { useDeviceEditorNavigation } from "../lib/use-device-editor-navigation.js";
import DeviceEditorHeader from "../components/DeviceEditorHeader.jsx";
import DeviceSearch from "../components/DeviceSearch.jsx";
import { buildDeviceSearchItems, filterDeviceSearchItems } from "../lib/device-search.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Network, Pencil, Plus, Trash2 } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { api } from "../lib/api.js";
import { useAuth } from "../lib/auth.jsx";
import { Card, Field, Modal, PageHeader, Toast, useToast } from "../components/ui.jsx";
import CoreManager from "../components/CoreManager.jsx";
import SplitterManager from "../components/SplitterManager.jsx";
import OdpInterfaceOrigins from "../components/OdpInterfaceOrigins.jsx";
import { CABLE_TYPES, getCableInfo } from "../lib/fiber.js";

const empty = { ...coordinateForm(), name: "", odc_id: "", location: "", cable_type: CABLE_TYPES[4].value, notes: "" };

export default function Odps() {
  const { user } = useAuth();
  const canWrite = user.role === "admin" || user.role === "operator";

  const [odps, setOdps] = useState([]);
  const [query, setQuery] = useState("");
  const [odcs, setOdcs] = useState([]);
  const [params, setParams] = useSearchParams();
  const selectedId = Number(params.get("odp")) || null;
  const setSelectedId = id => setParams(id ? { odp: String(id) } : {});
  const submitBusy = useRef(false);
  const [saving, setSaving] = useState(false);
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(empty);
  const [networkVersion, setNetworkVersion] = useState(0);
  const [toastState, setToastState] = useState(null);
  const toast = useToast(setToastState);

  const load = useCallback(async () => {
    const [p, d] = await Promise.all([api("/api/odps"), api("/api/odcs")]);
    setOdps(p);
    setOdcs(d);
  }, []);

  useEffect(() => {
    load().catch((e) => toast(e.message, "error"));
  }, [load, toast]);

  const networkChanged = useCallback(async () => {
    await load();
    setNetworkVersion((v) => v + 1);
  }, [load]);

  async function save(e) {
    e.preventDefault();
    if (submitBusy.current) return;
    submitBusy.current = true; setSaving(true);
    try {
      const body = { ...form, odc_id: Number(form.odc_id) };
      if (modal.mode === "add") await api("/api/odps", { method: "POST", body });
      else await api(`/api/odps/${modal.odp.id}`, { method: "PATCH", body: { ...modal.odp, ...body } });
      setModal(null);
      await load();
      toast("ODP tersimpan");
    } catch (err) {
      toast(err.message, "error");
    } finally { submitBusy.current = false; setSaving(false); }
  }

  async function remove(odp) {
    if (!confirm(`Hapus ODP "${odp.name}" beserta core assignment-nya?`)) return;
    try {
      await api(`/api/odps/${odp.id}`, { method: "DELETE" });
      if (selectedId === odp.id) setSelectedId(null);
      await load();
      toast("ODP dihapus");
    } catch (err) {
      toast(err.message, "error");
    }
  }

  const selected = odps.find((d) => d.id === selectedId);
  const navigation = useDeviceEditorNavigation({ selectedId: selected?.id, onSelect: setSelectedId, blocked: !!modal });
  const searchItems = useMemo(() => buildDeviceSearchItems({ odps, odcs }).filter(item => item.kind === "odp"), [odps, odcs]);
  const searchResults = useMemo(() => filterDeviceSearchItems(searchItems, query), [searchItems, query]);
  const shownOdps = searchResults.map(item => item.record);
  function chooseSearchResult(key) {
    const item = searchResults.find(result => result.key === key);
    if (!item || modal || saving) return;
    if (filterDeviceSearchItems(searchItems, item.name).some(result => result.key === key)) setQuery(item.name);
    navigation.open(item.id);
  }

  return (
    <div>
      <PageHeader title="Manajemen ODP" desc="Optical Distribution Point — klik nama/baris untuk langsung ke area input core, interface, dan splitter.">
        {canWrite && (
          <button
            className="btn btn-primary"
            onClick={() => {
              setForm({ ...empty, odc_id: odcs[0]?.id ?? "" });
              setModal({ mode: "add" });
            }}
          >
            <Plus size={15} /> Tambah ODP
          </button>
        )}
      </PageHeader>

      <div ref={navigation.listRef} role="region" aria-label="Daftar ODP" tabIndex={-1} className="mb-3 flex scroll-mt-16 flex-wrap items-center gap-3 focus:outline-none">
        <DeviceSearch
          value={query}
          items={searchResults}
          disabled={!!modal || saving}
          onSelect={chooseSearchResult}
          heading="Pilih perangkat untuk langsung ke area input"
          onChange={value => { navigation.cancelPending(); setQuery(value); }}
          placeholder="Cari ODP (nama, ODC, lokasi, kabel)…"
          className="w-full sm:max-w-xs"
        />
        {query && (
          <span className="text-xs text-mut">{shownOdps.length} dari {odps.length} ODP</span>
        )}
        {selected && (
          <button type="button" className="btn text-xs" aria-label={`Ke area input ODP ${selected.name}`} onClick={() => navigation.open(selected.id)}>
            Ke area input ODP
          </button>
        )}
      </div>

      <Card className="overflow-x-auto p-0">
        <table className="w-full">
          <thead className="border-b border-line">
            <tr>
              <th className="th">Nama</th>
              <th className="th">Induk ODC</th>
              <th className="th">Kabel</th>
              <th className="th">Lokasi</th>
              <th className="th">Core</th>
              {canWrite && <th className="th">Aksi</th>}
            </tr>
          </thead>
          <tbody>
            {shownOdps.map((d) => (
              <tr
                key={d.id}
                data-device-row={d.id}
                className={`cursor-pointer border-b border-line-soft last:border-0 hover:bg-panel2 ${d.id === selectedId ? "bg-panel2" : ""}`}
                onClick={() => navigation.open(d.id)}
              >
                <td className="td font-medium">
                  <button
                    type="button"
                    ref={d.id === selectedId ? navigation.rowRef : undefined}
                    aria-label={`Buka area input ODP ${d.name}`}
                    aria-current={d.id === selectedId ? "true" : undefined}
                    className="inline-flex scroll-mt-16 items-center gap-2 rounded text-left text-acc hover:underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-acc"
                    onClick={(event) => { event.stopPropagation(); navigation.open(d.id); }}
                  >
                    <span className="shrink-0 text-amber-400"><Network size={14} /></span>
                    {d.name}
                  </button>
                </td>
                <td className="td text-mut">{d.odc_name}</td>
                <td className="td text-mut">{getCableInfo(d.cable_type)?.label ?? d.cable_type}</td>
                <td className="td text-mut">{d.location || "-"}</td>
                <td className="td">{d.core_count}</td>
                {canWrite && (
                  <td className="td" onClick={(e) => e.stopPropagation()}>
                    <div className="flex gap-1">
                      <button
                        className="btn px-2 py-1"
                        title={`Edit ODP ${d.name}`}
                        onClick={() => {
                          setForm({ ...coordinateForm(d), name: d.name, odc_id: d.odc_id, location: d.location || "", cable_type: d.cable_type, notes: d.notes || "" });
                          setModal({ mode: "edit", odp: d });
                        }}
                      >
                        <Pencil size={13} />
                      </button>
                      <button className="btn px-2 py-1 text-red-400" title={`Hapus ODP ${d.name}`} onClick={() => remove(d)}>
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </td>
                )}
              </tr>
            ))}
            {shownOdps.length === 0 && (
              <tr>
                <td className="td py-8 text-center text-mut" colSpan={canWrite ? 6 : 5}>
                  {odps.length === 0 ? "Belum ada ODP." : `Tidak ada ODP yang cocok dengan "${query}".`}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>

      {selected && (
        <section className="mt-6 min-h-[calc(100dvh-4rem)]" data-device-editor="odp" aria-labelledby="odp-input-title">
          <DeviceEditorHeader kind="ODP" device={selected} parent={`ODC induk: ${selected.odc_name || "—"}`} canWrite={canWrite} navigation={navigation} />
          <div ref={navigation.firstRef} role="region" aria-label={`Asal interface ${selected.name}`} tabIndex={-1} className="scroll-mt-16 focus:outline-none">
            <OdpInterfaceOrigins reloadKey={networkVersion} key={selected.id} odpId={selected.id} odpName={selected.name} />
          </div>
          <div ref={navigation.coreRef} role="region" aria-label={`Core ODP ${selected.name}`} tabIndex={-1} className="mt-6 scroll-mt-16 focus:outline-none">
            <Card>
              <CoreManager
                key={`${selected.id}:${selected.cable_type}`}
                reloadKey={networkVersion}
                onChanged={networkChanged}
                source="odc_to_odp"
                parentId={selected.id}
                cableType={selected.cable_type}
                title={`Core Power ${selected.name}`}
              />
            </Card>
          </div>
          <div ref={navigation.splitterRef} role="region" aria-label={`Splitter ODP ${selected.name}`} tabIndex={-1} className="mt-6 scroll-mt-16 focus:outline-none">
            <Card>
              <SplitterManager key={`${selected.id}:${selected.cable_type}`} onChanged={networkChanged} parentType="odp" parentId={selected.id} title={`Splitter di ${selected.name}`} />
            </Card>
          </div>
        </section>
      )}

      <Modal busy={saving} open={!!modal} title={modal?.mode === "add" ? "Tambah ODP" : "Edit ODP"} onClose={() => { if (!saving) setModal(null); }}>
        <form onSubmit={save} className="space-y-3">
          <Field label="Nama ODP">
            <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </Field>
          <Field label="Induk ODC">
            <select className="input" value={form.odc_id} onChange={(e) => setForm({ ...form, odc_id: e.target.value })} required>
              <option value="" disabled>Pilih ODC…</option>
              {odcs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </Field>
          <Field label="Tipe Kabel">
            <select className="input" value={form.cable_type} onChange={(e) => setForm({ ...form, cable_type: e.target.value })}>
              {CABLE_TYPES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </Field>
          <Field label="Lokasi / Koordinat">
            <input
              className="input"
              value={form.location}
              onChange={(e) => setForm({ ...form, location: e.target.value })}
              placeholder="mis. Tiang depan pasar atau -0.7912, 100.6488"
            />
          </Field>
          <CoordinateFields form={form} onChange={setForm} />
          <Field label="Catatan">
            <textarea className="input" rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </Field>
          <button className="btn btn-primary w-full" disabled={saving}>{saving ? "Menyimpan…" : "Simpan"}</button>
        </form>
      </Modal>

      <Toast toast={toastState} />
    </div>
  );
}
