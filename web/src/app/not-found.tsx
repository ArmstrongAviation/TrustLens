"use client";

import { useI18n } from "@/components/UiPreferences";

import Link from "next/link";
import { DisplayControls } from "@/components/DisplayControls";

export default function NotFound() {
  const { t } = useI18n();
  return (
    <main
      style={{
        minHeight: "100vh",
        display: "grid",
        placeItems: "center",
        padding: "var(--space-xl)",
        background: "var(--surface-0)",
        color: "var(--text-primary)",
      }}
    >
      <div style={{ textAlign: "center" }}>
        <DisplayControls />
        <h1>404</h1>
        <p style={{ color: "var(--text-secondary)", margin: "var(--space-md) 0" }}>
          {t("This page could not be found.")}
        </p>
        <Link href="/" style={{ color: "var(--accent)" }}>
          {t("Return to TrustLens")}
        </Link>
        <footer style={{ marginTop: "var(--space-xl)", color: "var(--text-tertiary)" }}>
          {t("This website was developed with assistance from Codex and Claude.")}
        </footer>
      </div>
    </main>
  );
}
