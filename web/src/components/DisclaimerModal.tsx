"use client";

import { useI18n } from "@/components/UiPreferences";

import { useEffect, useRef } from "react";
import { LanguageSwitch } from "./DisplayControls";

interface DisclaimerModalProps {
  isOpen: boolean;
  kbVersion: string | null;
  kbBuiltAt: string | null;
  onAccept: () => void;
}

export function DisclaimerModal({
  isOpen,
  kbVersion,
  kbBuiltAt,
  onAccept,
}: DisclaimerModalProps) {
  const { t, locale } = useI18n();
  const acceptButtonRef = useRef<HTMLButtonElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen && acceptButtonRef.current) {
      acceptButtonRef.current.focus();
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
      }

      if (e.key === "Tab") {
        const buttons = modalRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)");
        const first = buttons?.[0];
        const last = buttons?.[buttons.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen]);

  if (!isOpen) return null;

  const hasKnowledgeBase = kbVersion !== null;

  return (
    <>
      <div
        className="modal-backdrop"
        aria-hidden="true"
        style={{
          position: "fixed",
          inset: 0,
          background: "rgba(0, 0, 0, 0.8)",
          zIndex: 9998,
        }}
      />
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="disclaimer-title"
        aria-describedby="disclaimer-content"
        style={{
          position: "fixed",
          top: "50%",
          left: "50%",
          transform: "translate(-50%, -50%)",
          background: "var(--surface-2)",
          border: "1px solid var(--surface-4)",
          borderRadius: "var(--radius-md)",
          padding: "var(--space-xl)",
          maxWidth: "600px",
          width: "90%",
          maxHeight: "80vh",
          overflow: "auto",
          zIndex: 9999,
        }}
      >
        <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: "var(--space-md)" }}>
          <LanguageSwitch />
        </div>
        <h2 id="disclaimer-title" style={{ marginBottom: "var(--space-lg)" }}>
          {t(hasKnowledgeBase ? "Legal Notice" : "Knowledge Base Not Built")}
        </h2>

        <div id="disclaimer-content" style={{ marginBottom: "var(--space-xl)" }}>
          {hasKnowledgeBase ? (
            <>
              <p style={{ marginBottom: "var(--space-md)", lineHeight: 1.6 }}>
                {t("The legal materials in this system are fixed snapshots, not automatically current law. Results apply only to the cited instrument version, capture date, jurisdiction, territorial scope, and binding level.")}
              </p>

              {kbBuiltAt && (
                <p
                  style={{
                    marginBottom: "var(--space-md)",
                    color: "var(--text-secondary)",
                    fontSize: "0.875rem",
                  }}
                >{t("Knowledge base built:")}{" "}{new Date(kbBuiltAt).toLocaleDateString(locale === "zh" ? "zh-CN" : "en-US")}
                  <br />{t("Version:")}{" "}{kbVersion}
                </p>
              )}

              <p
                style={{
                  marginBottom: "var(--space-md)",
                  padding: "var(--space-md)",
                  background: "var(--surface-3)",
                  borderRadius: "var(--radius-sm)",
                  borderLeft: "3px solid var(--accent)",
                }}
              >
                <strong>
                  {t("This tool provides evidence-oriented research assistance, not legal advice.")}
                </strong>{t("Verify the current official source and consult qualified counsel before relying on any result.")}</p>
            </>
          ) : (
            <p style={{ marginBottom: "var(--space-md)" }}>
              {t("Knowledge base not built. Run")}{" "}<code>npm run data:ingest</code>{t("to build the legal and humanities knowledge bases before using this tool.")}
            </p>
          )}
        </div>

        <button
          ref={acceptButtonRef}
          onClick={onAccept}
          style={{
            background: "var(--accent)",
            color: "var(--surface-0)",
            padding: "var(--space-sm) var(--space-xl)",
            borderRadius: "var(--radius-pill)",
            fontWeight: 600,
            width: "100%",
          }}
        >
          {t("I understand")}
        </button>
      </div>
    </>
  );
}
