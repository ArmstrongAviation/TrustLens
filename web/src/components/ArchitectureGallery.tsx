"use client";

import Image from "next/image";
import { Expand } from "lucide-react";
import { useId, useRef, useState, type RefObject } from "react";
import { useI18n } from "./UiPreferences";
import { DiagramViewer } from "./DiagramViewer";
import styles from "./ArchitectureGallery.module.css";

type DiagramAsset = {
  source: string;
  width: number;
  height: number;
  title: string;
};

const assets: Record<"en" | "zh", { system: DiagramAsset; knowledgeBase: DiagramAsset }> = {
  en: {
    system: { source: "/architecture/system-en.png", width: 3600, height: 2550, title: "System architecture" },
    knowledgeBase: { source: "/architecture/knowledge-base-en.png", width: 3200, height: 1800, title: "Knowledge base architecture" },
  },
  zh: {
    system: { source: "/architecture/system-zh.png", width: 3600, height: 2550, title: "System architecture" },
    knowledgeBase: { source: "/architecture/knowledge-base-zh.png", width: 3200, height: 1800, title: "Knowledge base architecture" },
  },
} as const;

export function ArchitectureGallery({ suspended = false }: { suspended?: boolean }) {
  // A disclaimer suspension resets any open viewer without reopening it later.
  return <GalleryContent key={String(suspended)} suspended={suspended} />;
}

function GalleryContent({ suspended }: { suspended: boolean }) {
  const { locale, t } = useI18n();
  const [openKind, setOpenKind] = useState<"system" | "knowledgeBase" | null>(null);
  const [failedSource, setFailedSource] = useState<string | null>(null);
  const systemTriggerRef = useRef<HTMLButtonElement>(null);
  const knowledgeBaseTriggerRef = useRef<HTMLButtonElement>(null);
  const systemId = useId();
  const knowledgeId = useId();
  const localeAssets = assets[locale];
  const openAsset = openKind ? localeAssets[openKind] : null;
  const renderSection = (kind: "system" | "knowledgeBase", id: string, triggerRef: RefObject<HTMLButtonElement | null>, description?: string) => {
    const asset = localeAssets[kind];
    return <section className={styles.section} aria-labelledby={id}>
      <div className={styles.heading}>
        <h2 id={id}>{t(asset.title)}</h2>
        <button ref={triggerRef} className={styles.action} type="button" disabled={suspended} onClick={() => setOpenKind(kind)}>
          <Expand size={16} aria-hidden="true" />{t("Enlarge diagram")}
        </button>
      </div>
      {description && <p className={styles.description}>{t(description)}</p>}
      <div className={styles.imageFrame}>
        <Image key={asset.source} src={asset.source} alt={t(asset.title)} width={asset.width} height={asset.height} unoptimized className={styles.image} onError={() => setFailedSource(asset.source)} />
      </div>
      {failedSource === asset.source && <p role="alert" className={styles.error}>{t("The diagram could not be loaded. Please try again later.")}</p>}
    </section>;
  };

  return (
    <div className={styles.gallery}>
      {renderSection("system", systemId, systemTriggerRef, "The system separates claim review and cultural bias review, with retrieval-backed evidence and clearly marked limitations.")}
      {renderSection("knowledgeBase", knowledgeId, knowledgeBaseTriggerRef)}
      {openAsset && !suspended && <DiagramViewer source={openAsset.source} width={openAsset.width} height={openAsset.height} title={openAsset.title} triggerRef={openKind === "system" ? systemTriggerRef : knowledgeBaseTriggerRef} onClose={() => setOpenKind(null)} />}
    </div>
  );
}
