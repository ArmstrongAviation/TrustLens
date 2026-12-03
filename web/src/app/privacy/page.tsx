"use client";

import { useI18n } from "@/components/UiPreferences";

import Link from "next/link";
import { DisplayControls } from "@/components/DisplayControls";

export default function PrivacyPage() {
  const { t } = useI18n();
  return (
    <div style={{ minHeight: "100vh", display: "grid", gridTemplateRows: "auto 1fr auto" }}>
      {/* Header */}
      <header className="workspace-header"
        style={{
          background: "var(--surface-1)",
          borderBottom: "1px solid var(--surface-3)",
          padding: "var(--space-lg) var(--space-xl)",
        }}
      >
        <div className="header-heading">
          <h1 style={{ marginBottom: "var(--space-sm)" }}>{t("TrustLens")}</h1>
          <p style={{ color: "var(--text-secondary)", fontSize: "0.875rem" }}>
            {t("Privacy Policy")}
          </p>
        </div>
        <DisplayControls />
      </header>

      {/* Main Content */}
      <main
        style={{
          maxWidth: "900px",
          width: "100%",
          margin: "0 auto",
          padding: "var(--space-xl)",
        }}
      >
        <div
          style={{
            background: "var(--surface-2)",
            border: "1px solid var(--surface-4)",
            borderRadius: "var(--radius-md)",
            padding: "var(--space-xl)",
          }}
        >
          <h2 style={{ marginBottom: "var(--space-lg)" }}>
            {t("Privacy and Data Handling")}
          </h2>
          <p style={{ marginBottom: "var(--space-lg)", fontWeight: 600 }}>
            {t("This tool provides evidence-oriented research assistance, not legal advice. Verify the current official source and consult qualified counsel before relying on any result.")}
          </p>

          <section style={{ marginBottom: "var(--space-lg)" }}>
            <h3 style={{ marginBottom: "var(--space-md)" }}>
              {t("Data Collection")}
            </h3>
            <p style={{ marginBottom: "var(--space-sm)" }}>
              {t("This tool does not require user registration or authentication. The following data may be processed during usage:")}
            </p>
            <ul
              style={{
                listStyle: "disc",
                paddingLeft: "var(--space-xl)",
                display: "grid",
                gap: "var(--space-xs)",
              }}
            >
              <li>
                {t("Claims submitted for review")}
              </li>
              <li>
                {t("Code submitted for bias analysis")}
              </li>
              <li>
                {t("Optional metadata (jurisdiction, dates, context)")}
              </li>
              <li>
                {t("When explicitly enabled, the configured Bocha search API may receive a company name and claim for one web search; the selected GPT or Grok model may receive validated results for display-only selection")}
              </li>
            </ul>
          </section>

          <section style={{ marginBottom: "var(--space-lg)" }}>
            <h3 style={{ marginBottom: "var(--space-md)" }}>
              {t("Data Retention")}
            </h3>
            <p style={{ marginBottom: "var(--space-sm)" }}>
              <strong>
                {t("Local storage:")}
              </strong>{t("Only the interface language is stored in browser localStorage. Submissions, outputs, and notice acknowledgement are not saved in browser storage. The entry notice requires acknowledgement on every visit.")}</p>
            <p style={{ marginBottom: "var(--space-sm)" }}>
              <strong>
                {t("In-page memory:")}
              </strong>{t("Your inputs, pending requests, and results remain in memory while you switch between sections on the current page. They are cleared when you refresh or close the page.")}</p>
            <p style={{ marginBottom: "var(--space-sm)" }}>
              <strong>
                {t("Server-side:")}
              </strong>{t("Raw submissions, credentials, and API keys are not written to disk by this application. When web evidence is enabled, enterprise queries and provider-returned evidence are held in a bounded shared memory cache. Cached results expire after 10 minutes and are removed during subsequent cache activity or cleared on process restart.")}</p>
            <p style={{ marginBottom: "var(--space-sm)" }}>
              <strong>
                {t("Optional course samples:")}
              </strong>{t("When the operator explicitly sets")}{" "}<code>SAMPLE_RETENTION=enabled</code>
              {t(", only de-identified samples may be stored for course demonstration and debugging in the configured local sample directory. The operator must define the course retention period, restrict filesystem access, and delete samples by removing those files and clearing the directory. Raw claims, raw code, names, identifiers, credentials, keys, and model payloads are never eligible for retention. Retention is disabled by default.")}
            </p>
            <p style={{ marginBottom: "var(--space-sm)" }}>
              <strong>
                {t("Third-party providers:")}
              </strong>{t("When you submit a claim or code for review, it is sent to the configured AI provider (Grok, GPT, or Claude) for analysis. If you explicitly enable enterprise web evidence, the selected Grok or GPT provider may search the public web using the company name and claim. The provider may apply its own retention policy. A shared relay may also apply logging or retention rules, which this application cannot override. Review the provider's terms of service for details.")}</p>
          </section>

          <section style={{ marginBottom: "var(--space-lg)" }}>
            <h3 style={{ marginBottom: "var(--space-md)" }}>
              {t("Data Use")}
            </h3>
            <p>
              {t("Submitted content is used solely to generate evidence-oriented research assistance. It is not used for training, marketing, or any purpose beyond fulfilling your immediate request.")}
            </p>
          </section>

          <section style={{ marginBottom: "var(--space-lg)" }}>
            <h3 style={{ marginBottom: "var(--space-md)" }}>
              {t("Security")}
            </h3>
            <p style={{ marginBottom: "var(--space-sm)" }}>
              {t("The application implements:")}
            </p>
            <ul
              style={{
                listStyle: "disc",
                paddingLeft: "var(--space-xl)",
                display: "grid",
                gap: "var(--space-xs)",
              }}
            >
              <li>
                {t("Request size limits")}
              </li>
              <li>
                {t("Rate limiting")}
              </li>
              <li>
                {t("Input validation")}
              </li>
              <li>
                {t("Same-origin CORS policy")}
              </li>
              <li>
                {t("Server-side API key storage")}
              </li>
            </ul>
          </section>

          <section>
            <h3 style={{ marginBottom: "var(--space-md)" }}>
              {t("Contact")}
            </h3>
            <p>
              {t("This is a course project demonstration. For questions about data handling, contact the project maintainer through the repository hosting platform.")}
            </p>
          </section>
        </div>

        <div style={{ marginTop: "var(--space-xl)", textAlign: "center" }}>
          <Link
            href="/"
            style={{
              display: "inline-block",
              padding: "var(--space-sm) var(--space-xl)",
              background: "var(--accent)",
              color: "var(--surface-0)",
              borderRadius: "var(--radius-pill)",
              fontWeight: 600,
            }}
          >
            {t("Return to Home")}
          </Link>
        </div>
      </main>

      {/* Footer */}
      <footer
        style={{
          background: "var(--surface-1)",
          borderTop: "1px solid var(--surface-3)",
          padding: "var(--space-lg) var(--space-xl)",
          textAlign: "center",
          color: "var(--text-tertiary)",
          fontSize: "0.875rem",
        }}
      >
        {t("This website was developed with assistance from Codex and Claude.")}
      </footer>
    </div>
  );
}
