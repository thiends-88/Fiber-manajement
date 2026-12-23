import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Boxes, ChevronLeft, ChevronRight, Network, Search, X } from "lucide-react";
import { DEVICE_SEARCH_PAGE_SIZE, normalizeDeviceSearch, rankDeviceSearchResults } from "../lib/device-search.js";
import "./device-search.css";

// items sudah dibatasi menurut filter/konteks halaman. Tidak melakukan fetch/mutasi.
export default function DeviceSearch({
  value, items, onChange, onSelect, disabled = false, className = "", label,
  placeholder = "Cari ODC atau ODP…",
  heading = "Pilih perangkat untuk membuka hasil pada menu ini",
  helpText = "Ketik ODC, ODP atau nama. Gunakan panah dan Enter untuk memilih. Escape menutup daftar.",
  emptyText = "Tidak ada perangkat yang cocok. Coba nama lain atau ubah filter.",
  renderItem, optionProps, revealOnMobile = true,
}) {
  const root = useRef(null), input = useRef(null), composing = useRef(false);
  const id = useId(), listId = `${id}-results`, helpId = `${id}-help`;
  const results = useMemo(() => rankDeviceSearchResults(items, value), [items, value]);
  const duplicateNames = useMemo(() => {
    const counts = new Map();
    for (const item of results) {
      const key = `${item.kind}:${normalizeDeviceSearch(item.name)}`;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return counts;
  }, [results]);
  const [expanded, setExpanded] = useState(false), [navigation, setNavigation] = useState(null);
  const activeIndex = navigation?.results === results ? navigation.index : -1;
  const page = navigation?.results === results ? navigation.page : 0;
  const open = expanded && !!value.trim() && !disabled;
  const start = page * DEVICE_SEARCH_PAGE_SIZE;
  const visible = results.slice(start, start + DEVICE_SEARCH_PAGE_SIZE), active = results[activeIndex];
  const optionId = item => `${listId}-${item.key}`;

  useEffect(() => {
    if (!open) return;
    const outside = event => { if (!root.current?.contains(event.target)) setExpanded(false); };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open]);
  useEffect(() => {
    if (!open || !revealOnMobile || window.innerWidth >= 640) return;
    const reveal = () => root.current?.scrollIntoView?.({ block: "start", behavior: "auto" });
    reveal();
    window.visualViewport?.addEventListener("resize", reveal);
    return () => window.visualViewport?.removeEventListener("resize", reveal);
  }, [open, revealOnMobile]);
  useEffect(() => {
    if (open && active) document.getElementById(`${listId}-${active.key}`)?.scrollIntoView?.({ block: "nearest" });
  }, [open, active, listId]);

  function choose(item) {
    if (disabled || !item || !results.some(result => result.key === item.key)) return;
    setExpanded(false); setNavigation(null); onSelect(item.key);
  }
  function move(index) {
    const next = Math.max(0, Math.min(results.length - 1, index));
    setExpanded(true);
    setNavigation({ results, index: next, page: Math.floor(next / DEVICE_SEARCH_PAGE_SIZE) });
  }
  function changePage(next) {
    setNavigation({ results, index: -1, page: next });
    input.current?.focus({ preventScroll: true });
  }
  function dismissOnEscape(event) {
    if (event.key !== "Escape" || !open || disabled || composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return false;
    event.preventDefault(); event.stopPropagation(); setExpanded(false);
    return true;
  }
  function onKeyDown(event) {
    if (disabled || composing.current || event.nativeEvent.isComposing || event.keyCode === 229 || dismissOnEscape(event)) return;
    if (event.key === "Tab") setExpanded(false);
    else if (value.trim() && results.length) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        move(!open || activeIndex < 0 ? (event.key === "ArrowDown" ? start : start + visible.length - 1)
          : activeIndex + (event.key === "ArrowDown" ? 1 : -1));
      } else if (open && (event.key === "Home" || event.key === "End")) {
        event.preventDefault(); move(event.key === "Home" ? 0 : results.length - 1);
      } else if (open && event.key === "Enter") {
        event.preventDefault(); choose(active || results[start]);
      }
    }
  }
  return <div ref={root} className={`device-search ${className}`} onKeyDown={dismissOnEscape} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setExpanded(false);
  }}>
    {label && <label className="label" htmlFor={id}>{label}</label>}
    <div className="relative">
      <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mut" />
      <input ref={input} id={id} className="input" role="combobox" aria-label={placeholder}
        aria-autocomplete="list" aria-expanded={open} aria-controls={open ? listId : undefined}
        aria-activedescendant={open && active ? optionId(active) : undefined} aria-describedby={helpId}
        autoComplete="off" spellCheck={false} disabled={disabled} placeholder={placeholder} value={value}
        onChange={event => { setExpanded(true); onChange(event.target.value); }} onFocus={() => setExpanded(true)}
        onKeyDown={onKeyDown} onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={() => { composing.current = false; }} />
      {value && <button type="button" className="device-search-clear text-mut hover:text-ink" disabled={disabled}
        aria-label="Bersihkan pencarian" onMouseDown={event => event.preventDefault()}
        onClick={() => { setExpanded(false); onChange(""); input.current?.focus(); }}><X size={15} /></button>}
    </div>
    <span id={helpId} className="sr-only">{helpText}</span>
    <span className="sr-only" role="status" aria-live="polite">{open ? `${results.length} perangkat cocok dengan pencarian dan filter.` : ""}</span>
    {open && <div className="device-search-menu">
      <p className="device-search-heading">{heading}</p>
      <ul id={listId} role="listbox" aria-label="Hasil pencarian perangkat" className="device-search-options">
        {visible.map((item, index) => {
          const duplicate = (duplicateNames.get(`${item.kind}:${normalizeDeviceSearch(item.name)}`) || 0) > 1;
          const Icon = item.kind === "odc" ? Boxes : Network;
          return <li {...optionProps?.(item)} key={item.key} id={optionId(item)} role="option" tabIndex={-1}
            aria-selected={start + index === activeIndex} aria-posinset={start + index + 1} aria-setsize={results.length}
            data-device-search-key={item.key} className="device-search-option"
            onMouseDown={event => event.preventDefault()} onClick={() => choose(item)}>
            {renderItem ? renderItem(item, duplicate) : <>
              <Icon size={17} className={item.kind === "odc" ? "text-amber-400" : "text-emerald-400"} aria-hidden="true" />
              <div className="min-w-0">
                <span className="device-search-name">{item.name}</span>
                <span className="device-search-meta">{item.kind.toUpperCase()}{item.parentName ? ` · ${item.kind === "odp" ? "ODC" : "OLT"} induk: ${item.parentName}` : ""}{duplicate ? ` · Rekaman ID ${item.id}` : ""}</span>
                {item.location && <span className="device-search-meta">{item.location}</span>}
              </div>
            </>}
          </li>;
        })}
      </ul>
      {!results.length && <p className="device-search-empty">{emptyText}</p>}
      {!!results.length && <div className="device-search-footer">
        <span>{start + 1}–{Math.min(start + DEVICE_SEARCH_PAGE_SIZE, results.length)} dari {results.length}</span>
        {results.length > DEVICE_SEARCH_PAGE_SIZE && <div className="flex gap-1">
          <button type="button" className="btn" disabled={!page} aria-label="Hasil pencarian sebelumnya" onMouseDown={event => event.preventDefault()} onClick={() => changePage(page - 1)}><ChevronLeft size={16} /></button>
          <button type="button" className="btn" disabled={start + DEVICE_SEARCH_PAGE_SIZE >= results.length} aria-label="Hasil pencarian berikutnya" onMouseDown={event => event.preventDefault()} onClick={() => changePage(page + 1)}><ChevronRight size={16} /></button>
        </div>}
      </div>}
    </div>}
  </div>;
}
