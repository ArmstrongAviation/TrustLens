"use client";

import { useEffect, useRef, useState } from "react";
import { DisplayControls } from "@/components/DisplayControls";
import { useI18n } from "@/components/UiPreferences";
import { DisclaimerModal } from "@/components/DisclaimerModal";
import { ClaimReviewForm } from "@/components/ClaimReviewForm";
import { ClaimReviewResult } from "@/components/ClaimReviewResult";
import { BiasReviewForm } from "@/components/BiasReviewForm";
import { BiasReviewResult } from "@/components/BiasReviewResult";
import { ScanText, CodeXml, ShieldCheck } from "lucide-react";
import { HomeOverview, CLAIM_DESCRIPTION, CODE_DESCRIPTION } from "@/components/HomeOverview";
import { WorkspaceNavigation, type WorkspaceSection } from "@/components/WorkspaceNavigation";
import type {
  ClaimReviewRequest,
  ClaimReviewResponse,
  ClaimConfigErrorResponse,
  BiasReviewRequest,
  BiasReviewResponse,
} from "@/contracts/api";

export default function HomePage() {
  const [activeTab, setActiveTab] = useState<WorkspaceSection>("home");
  const { t, locale } = useI18n();
  // Acknowledgement belongs to this visit, never a previous browser session.
  const [disclaimerAccepted, setDisclaimerAccepted] = useState(false);

  const [kbInfo, setKbInfo] = useState<{
    version: string | null;
    builtAt: string | null;
    hasKb: boolean;
  } | null>(null);

  const [claimLoading, setClaimLoading] = useState(false);
  const [claimResult, setClaimResult] = useState<
    | { type: "success"; data: ClaimReviewResponse; }
    | { type: "config_error"; data: ClaimConfigErrorResponse; }
    | null
  >(null);
  const [claimError, setClaimError] = useState<string | null>(null);
  const claimAbortRef = useRef<AbortController | null>(null);

  const [biasLoading, setBiasLoading] = useState(false);
  const [biasResult, setBiasResult] = useState<BiasReviewResponse | null>(null);
  const [biasError, setBiasError] = useState<string | null>(null);

  useEffect(() => () => claimAbortRef.current?.abort(), []);

  useEffect(() => {
    try {
      window.localStorage.removeItem("trustlens_disclaimer_accepted");
    } catch {
      // Storage may be disabled; the entry notice still works without it.
    }
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setDisclaimerAccepted(false);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  // Fetch KB info on mount
  useEffect(() => {
    fetch("/api/health")
      .then((res) => res.json())
      .then((data) => {
        const hasKb = data.status === "healthy" || data.status === "degraded";
        setKbInfo({
          version: data.retrieval?.pointer?.data_root_name || null,
          builtAt: data.retrieval?.pointer?.built_at || null,
          hasKb,
        });
      })
      .catch(() => {
        setKbInfo({ version: null, builtAt: null, hasKb: false });
      });
  }, []);

  const handleAcceptDisclaimer = () => {
    setDisclaimerAccepted(true);
  };

  const handleClaimSubmit = async (request: ClaimReviewRequest) => {
    setClaimLoading(true);
    setClaimResult(null);
    setClaimError(null);
    const controller = new AbortController();
    claimAbortRef.current = controller;

    try {
      const res = await fetch("/api/claim-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...request, responseLanguage: locale }),
        signal: controller.signal,
      });

      const data = await res.json();

      if (res.status === 503 && data.error?.code === "PROVIDER_NOT_CONFIGURED") {
        setClaimResult({ type: "config_error", data });
      } else if (!res.ok) {
        const code = data.error?.code ? ` (${data.error.code})` : "";
        throw new Error(`${t(data.error?.message || "Request failed")}${code}`);
      } else {
        setClaimResult({ type: "success", data });
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      if (error instanceof Error) setClaimError(error.message);
      else setClaimError(t("An error occurred during claim review"));
    } finally {
      if (claimAbortRef.current === controller) claimAbortRef.current = null;
      setClaimLoading(false);
    }
  };

  const handleClaimCancel = () => {
    claimAbortRef.current?.abort();
  };

  const handleBiasSubmit = async (request: BiasReviewRequest) => {
    setBiasLoading(true);
    setBiasResult(null);
    setBiasError(null);

    try {
      const res = await fetch("/api/bias-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...request, responseLanguage: locale }),
      });

      const data = await res.json();

      if (!res.ok && data.status !== "configuration_error") {
        throw new Error(t(data.error?.message || "Request failed"));
      }

      setBiasResult(data);
    } catch (error) {
      setBiasError(
        error instanceof Error
          ? error.message
          : t("An error occurred during bias review")
      );
    } finally {
      setBiasLoading(false);
    }
  };

  const showDisclaimer = !disclaimerAccepted;
  const handleNavigate = (section: WorkspaceSection) => {
    setActiveTab(section);
    // A tile becomes hidden on selection; keep keyboard focus in visible navigation.
    document.getElementById(`${section}-tab`)?.focus();
  };

  return (
    <>
      <DisclaimerModal
        isOpen={showDisclaimer}
        kbVersion={kbInfo?.version || null}
        kbBuiltAt={kbInfo?.builtAt || null}
        onAccept={handleAcceptDisclaimer}
      />
      <div className="workspace-shell"
        style={{ opacity: showDisclaimer ? 0.3 : 1, pointerEvents: showDisclaimer ? "none" : "auto" }}
        inert={showDisclaimer ? true : undefined}>
        <header className="workspace-header">
          <div className="workspace-brand"><ShieldCheck size={25} strokeWidth={1.6} aria-hidden="true" />
            <span>TrustLens{locale === "zh" && <small>立信审计台</small>}</span>
          </div>
          <WorkspaceNavigation active={activeTab} onNavigate={handleNavigate} />
          <DisplayControls />
        </header>
        <main className="workspace-main">
          <p className="workspace-notice">{t("This tool provides evidence-oriented research assistance, not legal advice.")}</p>
          {/* Keep all panels mounted: navigation never clears form state or aborts work. */}
          <div id="home-panel" role="tabpanel" aria-labelledby="home-tab" hidden={activeTab !== "home"} inert={activeTab !== "home" ? true : undefined}>
            <HomeOverview onNavigate={handleNavigate} suspended={showDisclaimer || activeTab !== "home"} />
          </div>
          <div id="claim-panel" role="tabpanel" aria-labelledby="claim-tab" hidden={activeTab !== "claim"} inert={activeTab !== "claim" ? true : undefined} className="review-panel claim-workspace">
            <div className="review-heading">
              <span className="review-icon"><ScanText size={27} strokeWidth={1.5} aria-hidden="true" /></span>
              <div><h1>{t("Claim Lens")}</h1><p>{t(CLAIM_DESCRIPTION)}</p></div>
            </div>
            <ol className="workflow-chips">
              {["Enter a claim", "Retrieve local sources", "Review cited evidence"].map((label, index) =>
                <li key={label}><span aria-hidden="true">{index + 1}</span>{t(label)}</li>)}
            </ol>
            <section className="review-input-card" aria-labelledby="claim-input-heading">
              <h2 id="claim-input-heading">{t("Submit Claim")}</h2>
              <ClaimReviewForm onSubmit={handleClaimSubmit} onCancel={handleClaimCancel} isLoading={claimLoading} />
              {claimError && <p role="alert" className="review-error">{claimError}</p>}
            </section>
            {claimResult && <ClaimReviewResult result={claimResult.data} isConfigError={claimResult.type === "config_error"} />}
          </div>
          <div id="bias-panel" role="tabpanel" aria-labelledby="bias-tab" hidden={activeTab !== "bias"} inert={activeTab !== "bias" ? true : undefined} className="review-panel code-workspace">
            <div className="review-heading">
              <span className="review-icon"><CodeXml size={27} strokeWidth={1.5} aria-hidden="true" /></span>
              <div><h1>{t("Code Lens")}</h1><p>{t(CODE_DESCRIPTION)}</p></div>
            </div>
            <ol className="workflow-chips">
              {["Enter code", "Locate potential risks", "Review suggestions"].map((label, index) =>
                <li key={label}><span aria-hidden="true">{index + 1}</span>{t(label)}</li>)}
            </ol>
            <section className="review-input-card" aria-labelledby="bias-input-heading">
              <h2 id="bias-input-heading">{t("Submit Code")}</h2>
              <BiasReviewForm onSubmit={handleBiasSubmit} isLoading={biasLoading} />
              {biasError && <p role="alert" className="review-error">{biasError}</p>}
            </section>
            {biasResult && <BiasReviewResult result={biasResult} />}
          </div>
        </main>
        <footer className="workspace-footer">
          <p><a href="/notices/data-sources.txt">{t("Text sources and licenses")}</a></p>
          <p>{t("This tool provides evidence-oriented research assistance, not legal advice.")}</p>
          <p>{t("This website was developed with assistance from Codex and Claude.")}</p>
        </footer>
      </div>
    </>
  );
}
