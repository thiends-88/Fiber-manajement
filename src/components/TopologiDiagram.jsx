import { useEffect, useMemo, useState } from "react";
import { GitBranch, Maximize2, Minus, Plus, Tag, X } from "lucide-react";
import { EDGE_STYLE, NODE_H, NODE_STYLE, NODE_W, buildTopologyGraph, buildUpstreamChains } from "../lib/topology.js";
import { Badge, Card, Empty } from "./ui.jsx";
import { STATUS } from "../lib/fiber.js";
import { matchesDeviceText } from "../lib/device-search.js";

const ZOOMS = [0.6, 0.75, 0.9, 1, 1.15, 1.3, 1.5];

/** Diagram alur jaringan: OLT → ODC → splitter → ODP (bisa bertingkat). */
export default function TopologiDiagram({ graph: suppliedGraph, olts, odcs, odps, splitters, links, feederPorts, cores = [], query = "", deviceKey = "", selectionRevision = null }) {
  const [selected, setSelected] = useState(null);
  const [searchTarget, setSearchTarget] = useState("");
  const [zoom, setZoom] = useState(1);
  const [labels, setLabels] = useState(true);

  const graph = useMemo(
    () => suppliedGraph || buildTopologyGraph({ olts, odcs, odps, splitters, links, feederPorts, cores }),
    [suppliedGraph, olts, odcs, odps, splitters, links, feederPorts, cores],
  );
  const cleanQuery = query.trim();
  const searchMatches = useMemo(
    () => deviceKey ? graph.nodes.filter(n => n.deviceKey === deviceKey) : cleanQuery
      ? graph.nodes.filter((n) => matchesDeviceText(cleanQuery, n.title, n.sub, n.searchText, NODE_STYLE[n.kind]?.label))
      : [],
    [graph, cleanQuery, deviceKey],
  );
  const searchMatchIds = useMemo(() => new Set(searchMatches.map((n) => n.id)), [searchMatches]);

  useEffect(() => {
    if (!cleanQuery && !deviceKey) {
      setSearchTarget("");
      setSelected(null);
      return;
    }
    if (searchMatches.length === 1 || (deviceKey && searchMatches.length && !searchMatches.some(n => n.id === searchTarget))) {
      setSearchTarget(searchMatches[0].id);
      setSelected(searchMatches[0].id);
    } else if (!searchMatches.some((n) => n.id === searchTarget)) {
      setSearchTarget("");
      setSelected(null);
    }
  }, [cleanQuery, deviceKey, searchMatches, searchTarget]);

  const firstDeviceId = deviceKey ? searchMatches[0]?.id : "";
  useEffect(() => {
    // Memilih ID yang sama lagi tetap membuka rinciannya setelah sorotan ditutup.
    if (firstDeviceId) { setSearchTarget(firstDeviceId); setSelected(firstDeviceId); }
  }, [firstDeviceId, selectionRevision]);

  // Alur core ke hulu dari simpul terpilih (OLT → … → simpul ini)
  const chains = useMemo(() => (selected ? buildUpstreamChains(graph, selected, { maxKedalaman: 80 }) : []), [graph, selected]);

  // Label otomatis disembunyikan bila garisnya terlalu banyak (biar tidak penuh)
  useEffect(() => {
    setLabels(graph.edges.length <= 45);
  }, [graph.edges.length]);

  // Sorot jalur (hulu + hilir) dari simpul yang dipilih
  const highlight = useMemo(() => {
    if (!selected && !cleanQuery && !deviceKey) return null;
    const ns = new Set(selected ? [selected] : searchMatchIds);
    const es = new Set();
    if (!selected) {
      graph.edges.forEach((e) => {
        if (ns.has(e.from) || ns.has(e.to)) es.add(e.id);
      });
      return { ns, es };
    }
    const walk = (start, dir) => {
      const queue = [start];
      while (queue.length) {
        const cur = queue.pop();
        const list = (dir === "up" ? graph.incoming : graph.outgoing).get(cur) ?? [];
        list.forEach((e) => {
          es.add(e.id);
          const next = dir === "up" ? e.from : e.to;
          if (!ns.has(next)) {
            ns.add(next);
            queue.push(next);
          }
        });
      }
    };
    walk(selected, "up");
    walk(selected, "down");
    return { ns, es };
  }, [selected, cleanQuery, deviceKey, searchMatchIds, graph]);

  if (!graph.nodes.length) {
    return <Empty text="Belum ada data jaringan untuk digambar. Tambahkan OLT, ODC, atau ODP terlebih dahulu." />;
  }

  const node = selected ? graph.nodes.find((n) => n.id === selected) : null;
  const parentNames = node ? (graph.incoming.get(node.id) ?? []).map((e) => graph.nodes.find((n) => n.id === e.from)?.title) : [];
  const childNames = node ? (graph.outgoing.get(node.id) ?? []).map((e) => graph.nodes.find((n) => n.id === e.to)?.title) : [];
  const zoomIdx = ZOOMS.indexOf(zoom);

  return (
    <div>
      {(cleanQuery || deviceKey) && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
          <Badge cls={searchMatches.length ? "bg-cyan-500/15 text-cyan-300" : "bg-amber-500/15 text-amber-300"}>
            {searchMatches.length} simpul cocok
          </Badge>
          {searchMatches.length > 1 && (
            <select
              className="input max-w-lg"
              aria-label="Pilih simpul hasil pencarian untuk menyorot jalur"
              value={searchTarget || selected || ""}
              onChange={(e) => {
                const id = e.target.value;
                setSearchTarget(id);
                setSelected(id || null);
              }}
            >
              <option value="">Pilih perangkat untuk menyorot jalurnya…</option>
              {searchMatches.map((n) => (
                <option key={n.id} value={n.id}>{NODE_STYLE[n.kind]?.label}: {n.title} — {n.sub}</option>
              ))}
            </select>
          )}
          {searchMatches.length === 0 && <span className="text-mut">Coba nama perangkat, core, atau warna lain.</span>}
        </div>
      )}
      {/* alat bantu tampilan */}
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
        <span className="text-mut">Klik simpul untuk menyorot jalurnya.</span>
        <div className="ml-auto flex items-center gap-1">
          <button
            className="btn px-2 py-1"
            title="Perkecil"
            disabled={zoomIdx <= 0}
            onClick={() => setZoom(ZOOMS[Math.max(0, zoomIdx - 1)])}
          >
            <Minus size={13} />
          </button>
          <span className="w-10 text-center tabular-nums text-mut">{Math.round(zoom * 100)}%</span>
          <button
            className="btn px-2 py-1"
            title="Perbesar"
            disabled={zoomIdx >= ZOOMS.length - 1}
            onClick={() => setZoom(ZOOMS[Math.min(ZOOMS.length - 1, zoomIdx + 1)])}
          >
            <Plus size={13} />
          </button>
          <button className="btn px-2 py-1" title="Ukuran normal" onClick={() => setZoom(1)}>
            <Maximize2 size={13} />
          </button>
          <button
            className={`btn px-2 py-1 ${labels ? "border-acc text-ink" : ""}`}
            title="Tampilkan/sembunyikan label garis"
            onClick={() => setLabels((v) => !v)}
          >
            <Tag size={13} /> Label
          </button>
          {selected && (
            <button className="btn px-2 py-1" onClick={() => setSelected(null)}>
              <X size={13} /> Hapus sorotan
            </button>
          )}
        </div>
      </div>

      {/* legenda */}
      <div className="mb-3 flex flex-wrap gap-3 text-[11px] text-mut">
        {Object.entries(NODE_STYLE).map(([k, v]) => (
          <span key={k} className="flex items-center gap-1.5">
            <span className="inline-block h-3 w-3 rounded" style={{ background: v.color }} />
            {v.label}
          </span>
        ))}
        <span className="mx-1 opacity-40">|</span>
        {Object.entries(EDGE_STYLE).map(([k, v]) => (
            <span key={k} className="flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-5 rounded" style={{ background: v.color }} />
            {v.label}
          </span>
        ))}
        <span className="mx-1 opacity-40">|</span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-full border border-black/40 bg-mut" />
          core masuk ODP
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-sm border border-black/40 bg-mut" />
          core power ODP
        </span>
      </div>
      <p className="mb-3 text-[11px] text-mut">
        ODC yang sama dapat tampil lebih dari sekali karena setiap core/jalur masuk dipisahkan agar sumber interface tidak tercampur. Warna garis feed, cascade, dan output mengikuti warna core kabel ODC asal (TIA/EIA-598). Pada kotak ODP: titik bulat di kanan-bawah adalah core yang masuk, kotak kecil di kiri-bawah adalah core power ODP (kabel ODP sendiri). Klik simpul untuk rincian core dan alur hulu.
      </p>

      <Card className="overflow-x-auto p-3">
        <svg
          role="group"
          aria-label="Diagram jalur interface OLT sampai ODP"
          width={graph.width * zoom}
          height={graph.height * zoom}
          viewBox={`0 0 ${graph.width} ${graph.height}`}
          onClick={() => setSelected(null)}
          style={{ display: "block" }}
        >
          {/* garis penghubung */}
          {graph.edges.map((e) => {
            const dim = highlight && !highlight.es.has(e.id);
            return (
              <g key={e.id} opacity={dim ? 0.16 : 1}>
                <path
                  d={e.path}
                  fill="none"
                  stroke={e.color}
                  strokeWidth={highlight && highlight.es.has(e.id) ? 2.2 : 1.5}
                  strokeOpacity={e.dashed ? 0.75 : 0.9}
                  strokeDasharray={e.dashed ? "5 4" : undefined}
                />
                <polygon
                  points={`${e.x2},${e.y2} ${e.x2 - 7},${e.y2 - 4} ${e.x2 - 7},${e.y2 + 4}`}
                  fill={e.color}
                />
                {labels && (
                  <text
                    x={e.mx}
                    y={e.my}
                    fontSize={9}
                    textAnchor="middle"
                    fill={e.color}
                    stroke="var(--color-panel)"
                    strokeWidth={3}
                    paintOrder="stroke"
                    strokeLinejoin="round"
                  >
                    {e.label}
                  </text>
                )}
              </g>
            );
          })}

          {/* simpul */}
          {graph.nodes.map((n) => {
            const st = NODE_STYLE[n.kind] ?? NODE_STYLE.odc;
            const dim = highlight && !highlight.ns.has(n.id);
            const isSel = selected === n.id;
            return (
              <g
                key={n.id}
                role="button"
                tabIndex={0}
                aria-label={`${NODE_STYLE[n.kind]?.label || "Simpul"}: ${n.fullTitle || n.title}${n.sourceLabel ? `, ${n.sourceLabel}` : ""}`}
                aria-pressed={isSel}
                data-diagram-device-key={n.deviceKey}
                onKeyDown={(ev) => {
                  if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); ev.stopPropagation(); setSelected(isSel ? null : n.id); }
                }}
                transform={`translate(${n.x},${n.y})`}
                opacity={dim ? 0.22 : 1}
                style={{ cursor: "pointer" }}
                onClick={(ev) => {
                  ev.stopPropagation();
                  setSelected(isSel ? null : n.id);
                }}
              >
                <title>{`${n.fullTitle || n.title} · ${n.sub}${n.sourceLabel ? ` · ${n.sourceLabel}` : ""}`}</title>
                <rect
                  width={NODE_W}
                  height={NODE_H}
                  rx={10}
                  fill="var(--color-panel)"
                  stroke={isSel ? "var(--color-acc)" : "var(--color-line)"}
                  strokeWidth={isSel ? 2 : 1}
                />
                <rect x={0} y={0} width={4} height={NODE_H} rx={2} fill={st.color} />
                <text x={14} y={24} fontSize={12.5} fontWeight={600} fill="var(--color-ink)">
                  {n.title}
                </text>
                <text x={14} y={41} fontSize={10.5} fill="var(--color-mut)">
                  {n.sub}
                </text>
                {/* titik warna core masuk (TIA/EIA-598), kanan-bawah simpul ODP */}
                {n.kind === "odp" &&
                  (n.coreIn ?? []).slice(0, 8).map((c, i) => (
                    <circle
                      key={`${c.odcId}-${c.core}-${c.port ?? "d"}`}
                      cx={NODE_W - 10 - i * 12}
                      cy={NODE_H - 10}
                      r={4.5}
                      fill={c.hex}
                      stroke="var(--color-line)"
                      strokeWidth={0.8}
                    >
                      <title>{`core masuk: core ${c.core} • Warna dari ${c.odcName} (${c.port != null ? `out ${c.port}` : "sambungan langsung"})`}</title>
                    </circle>
                  ))}
                {/* core power ODP (kabel ODP sendiri) — kotak warna di kiri-bawah */}
                {n.kind === "odp" &&
                  (n.powerCores ?? []).slice(0, 6).map((c, i) => (
                    <rect
                      key={`pw-${c.core}`}
                      x={10 + i * 12}
                      y={NODE_H - 15}
                      width={9}
                      height={9}
                      rx={2}
                      fill={c.hex}
                      stroke="var(--color-line)"
                      strokeWidth={0.8}
                    >
                      <title>{`core power ODP: core ${c.core} • ${c.colorName} • ${STATUS[c.status]?.label ?? c.status}`}</title>
                    </rect>
                  ))}
              </g>
            );
          })}
        </svg>
      </Card>

      {/* info simpul terpilih */}
      {node && (
        <Card className="mt-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge cls="bg-acc/15 text-ink" >{NODE_STYLE[node.kind]?.label}</Badge>
            <span className="font-semibold">{node.fullTitle || node.title}</span>
            <span className="text-mut">{node.sub}</span>
          </div>
          {node.sourceLabel && <p className="mt-2 text-xs text-cyan-300">Sumber jalur: {node.sourceLabel}</p>}
          <div className="mt-2 grid gap-1 text-xs text-mut sm:grid-cols-2">
            <div>
              <span className="text-ink">Masuk dari: </span>
              {parentNames.length ? parentNames.join(", ") : "— (simpul awal)"}
            </div>
            <div>
              <span className="text-ink">Keluar ke: </span>
              {childNames.length ? childNames.join(", ") : "— (ujung)"}
            </div>
          </div>

          {node.kind === "odp" && node.coreIn?.length > 0 && (
            <div className="mt-3">
              <div className="mb-1 text-xs font-semibold">Core masuk (warna TIA/EIA-598)</div>
              <div className="flex flex-wrap gap-1.5">
                {node.coreIn.map((c) => (
                  <span
                    key={`${c.odcId}-${c.core}-${c.port ?? "d"}`}
                    className="inline-flex items-center gap-1.5 rounded-md border border-line bg-panel2 px-2 py-0.5 text-[11px]"
                  >
                    <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full border border-black/30" style={{ background: c.hex }} />
                    <span className="font-medium">Core {c.core}</span>
                    <span className="text-mut">
                      · {c.colorName} · {c.odcName} · {c.port != null ? `out ${c.port}` : "sambungan langsung"}
                    </span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Core milik kabel ODP sendiri yang dipakai sebagai power/output ODP */}
          {node.kind === "odp" && node.powerCores?.length > 0 && (
            <div className="mt-3">
              <div className="mb-1 text-xs font-semibold">Core power ODP (kabel ODP sendiri)</div>
              <div className="flex flex-wrap gap-1.5">
                {node.powerCores.map((c) => (
                  <span
                    key={c.core}
                    className="inline-flex items-center gap-1.5 rounded-md border border-line bg-panel2 px-2 py-0.5 text-[11px]"
                  >
                    <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full border border-black/30" style={{ background: c.hex }} />
                    <span className="font-medium">Core {c.core}</span>
                    <span className="text-mut">
                      · {c.colorName} · {STATUS[c.status]?.label ?? c.status}
                    </span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Alur core ke hulu: jawaban "core ini datang dari mana?" */}
          {chains.length > 0 && (
            <div className="mt-3">
              <div className="mb-1 flex items-center gap-2 text-xs font-semibold">
                <GitBranch size={13} className="text-cyan-400" /> Alur core sampai ke sini
              </div>
              <div className="space-y-1.5">
                {chains.map((c, i) => (
                  <div key={i} className="flex flex-wrap items-center gap-1 text-[11px]">
                    {c.langkah.map((l, j) => (
                      <span key={l.node.id} className="flex items-center gap-1">
                        {j > 0 && (
                          <span className="text-mut">
                            {c.langkah[j - 1]?.edge?.label ? <span className="mr-0.5 rounded bg-panel2 px-1">{c.langkah[j - 1].edge.label}</span> : null}→
                          </span>
                        )}
                        <span
                          className="rounded-md border border-line bg-panel2 px-1.5 py-0.5 font-medium"
                          style={{ borderLeftColor: NODE_STYLE[l.node.kind]?.color, borderLeftWidth: 3 }}
                        >
                          {l.node.fullTitle || l.node.title}
                        </span>
                      </span>
                    ))}
                    {!c.lengkap && <span className="text-amber-300">(jalur terpotong — periksa data cascade)</span>}
                  </div>
                ))}
              </div>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
