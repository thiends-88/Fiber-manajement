import { useEffect } from "react";

// Hanya sesudah hasil dipilih, bukan setiap ketikan/refresh. Pilihan baru atau
// ketikan berikutnya membatalkan frame lama agar tidak merebut fokus pencarian.
export function useDeviceSearchFocus(selection, targetRef) {
  useEffect(() => {
    if (!selection) return;
    const frame = requestAnimationFrame(() => {
      const target = targetRef.current;
      if (!target?.isConnected || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      target.focus?.({ preventScroll: true });
      target.scrollIntoView?.({ block: "start", behavior: "instant", inline: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [selection, targetRef]);
}
