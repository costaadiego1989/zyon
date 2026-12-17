import React, { useEffect, useRef, useState } from "react";
import "./scrollable-listing.css";

export function ScrollableListing({ label, children }: { label: string; children: React.ReactNode }) {
  const viewport = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  useEffect(() => {
    const el = viewport.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setOverflow(el.scrollWidth > el.clientWidth + 1));
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, []);
  return <>
    {overflow && <p className="listing-scroll-hint">Role para os lados para ver todas as colunas.</p>}
    <div className="listing-scroll" ref={viewport} role="region" aria-label={label} tabIndex={overflow ? 0 : undefined}>
      {children}
    </div>
  </>;
}
