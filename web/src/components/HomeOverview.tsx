"use client";

import { ArrowUpRight, ScanText, CodeXml, Fingerprint } from "lucide-react";
import { useEffect, useRef } from "react";
import { useI18n } from "./UiPreferences";
import { ArchitectureGallery } from "./ArchitectureGallery";
import type { WorkspaceSection } from "./WorkspaceNavigation";

export const CLAIM_DESCRIPTION = "Review public claims against local legal sources, with traceable citations and clear limits.";
export const CODE_DESCRIPTION = "Review code for cultural, language and accessibility risks, with located snippets and suggestions.";

export function HomeOverview({ onNavigate, suspended }: {
  onNavigate: (section: WorkspaceSection) => void;
  suspended: boolean;
}) {
  const { t, locale } = useI18n();
  const arrived = useRef(false);
  const overview = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (suspended) overview.current?.classList.remove("home-arrival");
    else if (!arrived.current) {
      arrived.current = true;
      overview.current?.classList.add("home-arrival");
    }
  }, [suspended]);
  return <div ref={overview} className="home-overview" onAnimationEnd={() => overview.current?.classList.remove("home-arrival")}>
    <section className="home-hero">
      <div className={`hero-linework${suspended ? "" : " hero-breathe"}`} aria-hidden="true"><Fingerprint size={250} strokeWidth={0.65} /></div>
      <p className="hero-eyebrow">{t("Evidence and Trust")} <span aria-hidden="true">· 信</span></p>
      <h1>TrustLens{locale === "zh" && <> <span className="hero-chinese">立信审计台</span></>}</h1>
      <p className="hero-description">{t("This tool provides evidence-oriented research assistance, grounded in the Chinese civilizational concept of")}{" "}<em>信</em>{" "}{t("(xin): trustworthiness, keeping one's word, and honest disclosure of uncertainty.")}</p>
    </section>
    <div className="feature-grid">
      <button type="button" className="feature-tile feature-claim" onClick={() => onNavigate("claim")}>
        <span className="tile-top"><ScanText className={suspended ? undefined : "retrieval-breathe"} size={30} strokeWidth={1.5} aria-hidden="true" /><ArrowUpRight size={23} aria-hidden="true" /></span>
        <span className="tile-title">{t("Claim Lens")}</span>
        <span className="tile-description">{t(CLAIM_DESCRIPTION)}</span>
        <span className="tile-action">{t("Open Claim Lens")} <span aria-hidden="true">→</span></span>
      </button>
      <button type="button" className="feature-tile feature-code" onClick={() => onNavigate("bias")}>
        <span className="tile-top"><CodeXml size={30} strokeWidth={1.5} aria-hidden="true" /><ArrowUpRight size={23} aria-hidden="true" /></span>
        <span className="tile-title">{t("Code Lens")}</span>
        <span className="tile-description">{t(CODE_DESCRIPTION)}</span>
        <span className="tile-action">{t("Open Code Lens")} <span aria-hidden="true">→</span></span>
      </button>
    </div>
    <ArchitectureGallery suspended={suspended} />
  </div>;
}
