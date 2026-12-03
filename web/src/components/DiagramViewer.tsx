"use client";

import Image from "next/image";
import { Maximize, Minus, Plus, X } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "./UiPreferences";
import styles from "./ArchitectureGallery.module.css";

const MAX_ZOOM = 8;

export function DiagramViewer({ source, width, height, title, triggerRef, onClose }: { source: string; width: number; height: number; title: string; triggerRef: RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const { t } = useI18n();
  const titleId = useId();
  const hintId = useId();
  const backdropRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [fitWidth, setFitWidth] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [failedSource, setFailedSource] = useState<string | null>(null);

  useLayoutEffect(() => {
    const trigger = triggerRef.current;
    const backdrop = backdropRef.current!;
    const dialog = dialogRef.current!;
    const viewport = viewportRef.current!;
    const previousOverflow = document.body.style.overflow;
    const siblings = Array.from(document.body.children).filter((node): node is HTMLElement => node instanceof HTMLElement && node !== backdrop);
    const previousInert = siblings.map(node => [node, node.getAttribute("inert")] as const);
    siblings.forEach(node => node.setAttribute("inert", ""));
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();

    function fit() {
      // The fallback is for layout-less environments; browsers use the measured scroll region.
      const availableWidth = viewport.clientWidth || Math.max(1, window.innerWidth - 64);
      const availableHeight = viewport.clientHeight || Math.max(1, window.innerHeight - 180);
      setFitWidth(Math.min(availableWidth, availableHeight * (width / height), width));
    }
    fit();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(fit) : null;
    observer?.observe(viewport);
    window.addEventListener("resize", fit);

    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", fit);
      previousInert.forEach(([node, value]) => {
        if (value === null) node.removeAttribute("inert");
        else node.setAttribute("inert", value);
      });
      if (document.body.style.overflow === "hidden") document.body.style.overflow = previousOverflow;
      // Do not steal focus if another dialog has already taken it (e.g. a disclaimer).
      if (trigger?.isConnected && (dialog.contains(document.activeElement) || document.activeElement === document.body)) trigger.focus();
    };
  }, [triggerRef, width, height]);

  function resetFit() {
    setZoom(1);
    if (viewportRef.current) {
      viewportRef.current.scrollTop = 0;
      viewportRef.current.scrollLeft = 0;
    }
  }

  return createPortal(
    <div ref={backdropRef} className={styles.backdrop} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={hintId} className={styles.dialog}
        onKeyDown={event => {
          if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); }
          if (event.key !== "Tab") return;
          const focusable = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), [tabindex="0"]'));
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        }}>
        <div className={styles.viewerHeading}>
          <h2 id={titleId}>{t(title)}</h2>
          <button ref={closeRef} type="button" className={styles.iconButton} aria-label={t("Close diagram")} onClick={onClose}><X size={20} aria-hidden="true" /></button>
        </div>
        <div className={styles.toolbar}>
          <button className={styles.iconButton} type="button" aria-label={t("Zoom out")} disabled={zoom <= 1} onClick={() => setZoom(value => Math.max(1, value - 0.5))}><Minus size={18} aria-hidden="true" /></button>
          <output className={styles.zoomOutput} aria-label={t("Diagram zoom")} aria-live="polite">{Math.round(zoom * 100)}%</output>
          <button className={styles.iconButton} type="button" aria-label={t("Zoom in")} disabled={zoom >= MAX_ZOOM} onClick={() => setZoom(value => Math.min(MAX_ZOOM, value + 0.5))}><Plus size={18} aria-hidden="true" /></button>
          <button className={styles.action} type="button" onClick={resetFit}><Maximize size={16} aria-hidden="true" />{t("Fit diagram")}</button>
        </div>
        <p id={hintId} className={styles.hint}>{t("Scroll to explore the enlarged diagram.")}</p>
        {failedSource === source && <p role="alert" className={styles.error}>{t("The diagram could not be loaded. Please try again later.")}</p>}
        <div ref={viewportRef} className={styles.viewport} role="region" aria-label={t("Diagram viewport")} tabIndex={0}>
          <div className={styles.imageStage} style={{ width: fitWidth * zoom }}>
            <Image key={source} src={source} alt={t(title)} width={width} height={height} unoptimized className={styles.image} onError={() => setFailedSource(source)} />
          </div>
        </div>
      </div>
    </div>, document.body,
  );
}
