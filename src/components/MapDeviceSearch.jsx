import { MapPin } from "lucide-react";
import DeviceSearch from "./DeviceSearch.jsx";
import { MAP_TYPES } from "../lib/network-map.js";
import { coordinateText } from "../lib/coordinates.js";

export default function MapDeviceSearch({ value, nodes, onChange, onSelect, disabled = false, fullPage = false }) {
  return <DeviceSearch value={value} items={nodes} onChange={onChange} onSelect={onSelect} disabled={disabled}
    className="map-device-search" label={fullPage ? undefined : "Cari / pilih perangkat"}
    placeholder={fullPage ? "Cari ODC / ODP…" : "Cari nama, lokasi, atau induk…"}
    heading={fullPage ? "Pilih ODC/ODP untuk menuju titik & popup" : "Pilih perangkat untuk menuju titik & detail"}
    helpText={fullPage ? "Ketik ODC, ODP atau nama. Pilih hasil untuk menuju titik tanpa keluar layar penuh. Escape menutup saran; Escape berikutnya keluar layar penuh."
      : "Ketik OLT, ODC, ODP atau nama. Gunakan panah dan Enter, atau pilih hasil untuk menuju titik dan membuka detail. Escape menutup daftar."}
    emptyText={fullPage ? "Tidak ada ODC/ODP yang cocok. Coba kata lain atau reset filter peta." : undefined}
    revealOnMobile={!fullPage}
    optionProps={node => ({ "data-map-search-key": node.key })}
    renderItem={(node, duplicate) => {
      const valid = node.coordinates.status === "valid";
      const parent = node.kind === "odp" ? node.odcName : node.kind === "odc" ? node.oltName : "";
      return <>
        <MapPin size={17} style={{ color: MAP_TYPES[node.kind].color }} aria-hidden="true" />
        <div className="min-w-0">
          <span className="device-search-name">{node.name}</span>
          <span className="device-search-meta">{MAP_TYPES[node.kind].label}{parent ? ` · ${parent}` : ""}{duplicate ? ` · Rekaman ID ${node.id}` : ""}</span>
          <span className={`device-search-meta${valid ? "" : " device-search-missing"}`}>{valid ? coordinateText(node.coordinates) : "Belum ada koordinat valid · buka detail"}</span>
        </div>
      </>;
    }} />;
}
