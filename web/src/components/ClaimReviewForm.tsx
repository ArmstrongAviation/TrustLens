"use client";

import { useI18n } from "@/components/UiPreferences";

import { useState } from "react";
import type { ClaimReviewRequest } from "@/contracts/api";

interface ClaimReviewFormProps {
  onSubmit: (request: ClaimReviewRequest) => void;
  isLoading: boolean;
  onCancel?: () => void;
}

export function ClaimReviewForm({ onSubmit, isLoading, onCancel }: ClaimReviewFormProps) {
  const { t } = useI18n();
  const [claim, setClaim] = useState("");
  const [jurisdiction, setJurisdiction] = useState<"CN" | "US" | "EU">("CN");
  const [claimDate, setClaimDate] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [language, setLanguage] = useState<"zh" | "en">("zh");
  const [includeHumanitiesContext, setIncludeHumanitiesContext] = useState(false);
  const [includeEnterpriseWebEvidence, setIncludeEnterpriseWebEvidence] = useState(false);
  const [provider, setProvider] = useState<"grok" | "openai_codex_compatible">("grok");

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit({
      claim: claim.trim(),
      jurisdiction,
      claimDate: claimDate || null,
      companyName: companyName.trim() || null,
      language,
      includeHumanitiesContext,
      includeEnterpriseWebEvidence,
      provider,
    });
  };

  return (
    <form className="review-form" onSubmit={handleSubmit} style={{ display: "grid", gap: "var(--space-md)" }}>
      <div>
        <label htmlFor="claim" style={{ display: "block", marginBottom: "var(--space-xs)" }}>
          {t("Claim")}
        </label>
        <textarea
          id="claim"
          value={claim}
          onChange={(e) => setClaim(e.target.value)}
          placeholder={t("Enter claim to review (max 2000 characters)")}
          rows={4}
          maxLength={2000}
          required
          disabled={isLoading}
        />
        <div style={{ fontSize: "0.75rem", color: "var(--text-tertiary)", marginTop: "var(--space-xs)" }}>
          {claim.length}{" "}{t("/ 2000 characters")}</div>
      </div>

      <div className="form-field-grid">
        <div>
          <label htmlFor="jurisdiction" style={{ display: "block", marginBottom: "var(--space-xs)" }}>
            {t("Jurisdiction")}
          </label>
          <select
            id="jurisdiction"
            value={jurisdiction}
            onChange={(e) => setJurisdiction(e.target.value as "CN" | "US" | "EU")}
            disabled={isLoading}
          >
            <option value="CN">
              {t("China (CN)")}
            </option>
            <option value="US">
              {t("United States (US)")}
            </option>
            <option value="EU">
              {t("European Union (EU)")}
            </option>
          </select>
        </div>

        <div>
          <label htmlFor="claimDate" style={{ display: "block", marginBottom: "var(--space-xs)" }}>
            {t("Claim Date (optional)")}
          </label>
          <input
            type="date"
            id="claimDate"
            value={claimDate}
            onChange={(e) => setClaimDate(e.target.value)}
            disabled={isLoading}
          />
        </div>
      </div>

      <div>
          <label htmlFor="companyName" style={{ display: "block", marginBottom: "var(--space-xs)" }}>
          {t(includeEnterpriseWebEvidence ? "Company Name (required for web evidence)" : "Company Name (optional)")}
        </label>
        <input
          type="text"
          id="companyName"
          value={companyName}
          onChange={(e) => setCompanyName(e.target.value)}
          placeholder={t("Company name")}
          required={includeEnterpriseWebEvidence}
          disabled={isLoading}
        />
      </div>

      <div className="form-field-grid">
        <div>
          <label htmlFor="language" style={{ display: "block", marginBottom: "var(--space-xs)" }}>
            {t("Language")}
          </label>
          <select
            id="language"
            value={language}
            onChange={(e) => setLanguage(e.target.value as "zh" | "en")}
            disabled={isLoading}
          >
            <option value="zh">
              {t("Chinese (zh)")}
            </option>
            <option value="en">
              {t("English (en)")}
            </option>
          </select>
        </div>

        <div>
          <label htmlFor="provider" style={{ display: "block", marginBottom: "var(--space-xs)" }}>
            {t("Provider")}
          </label>
          <select
            id="provider"
            value={provider}
            onChange={(e) => setProvider(e.target.value as "grok" | "openai_codex_compatible")}
            disabled={isLoading}
          >
            <option value="grok">Grok</option>
            <option value="openai_codex_compatible">
              {t("GPT (OpenAI-compatible)")}
            </option>
          </select>
        </div>
      </div>

      <div>
        <label
          htmlFor="includeHumanitiesContext"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "var(--space-xs)",
            cursor: "pointer",
            width: "fit-content",
          }}
        >
          <input
            id="includeHumanitiesContext"
            type="checkbox"
            checked={includeHumanitiesContext}
            onChange={(e) => setIncludeHumanitiesContext(e.target.checked)}
            disabled={isLoading}
          />
          {t("Include humanities context (信 / xin background)")}
        </label>
        <p style={{ fontSize: "0.875rem", color: "var(--text-secondary)" }}>{t("When enabled, a separate model call selects original humanities sentences for display only. They are not sent to the legal reviewer.")}</p>
      </div>

      <div>
        <label
          htmlFor="includeEnterpriseWebEvidence"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "var(--space-xs)",
            cursor: "pointer",
            width: "fit-content",
          }}
        >
          <input
            id="includeEnterpriseWebEvidence"
            type="checkbox"
            checked={includeEnterpriseWebEvidence}
            onChange={(e) => setIncludeEnterpriseWebEvidence(e.target.checked)}
            disabled={isLoading}
          />
          {t("Search public web for enterprise evidence")}
        </label>
        <p style={{ fontSize: "0.875rem", color: "var(--text-secondary)" }}>
          {t("Uses the selected provider's web search. Results are provider-attested, display-only, and do not change the legal verdict.")}
        </p>
      </div>

      <div style={{ display: "flex", gap: "var(--space-sm)", alignItems: "center", flexWrap: "wrap" }}>
        <button
          type="submit"
          disabled={isLoading || !claim.trim()}
          style={{
            background: isLoading || !claim.trim() ? "var(--surface-3)" : "var(--accent)",
            color: isLoading || !claim.trim() ? "var(--text-tertiary)" : "var(--surface-0)",
            padding: "var(--space-sm) var(--space-xl)",
            borderRadius: "var(--radius-pill)",
            fontWeight: 600,
            cursor: isLoading || !claim.trim() ? "not-allowed" : "pointer",
          }}
        >
          {t(isLoading ? "Reviewing..." : "Review Claim")}
        </button>
        {isLoading && onCancel && (
          <button type="button" onClick={onCancel} style={{ padding: "var(--space-sm) var(--space-lg)" }}>
            {t("Cancel")}
          </button>
        )}
      </div>
    </form>
  );
}
