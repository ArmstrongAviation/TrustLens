"use client";

import { useI18n } from "@/components/UiPreferences";

import { useState } from "react";
import type { BiasReviewRequest } from "@/contracts/api";

interface BiasReviewFormProps {
  onSubmit: (request: BiasReviewRequest) => void;
  isLoading: boolean;
}

const MAX_CODE_LENGTH = 40000;

export function BiasReviewForm({ onSubmit, isLoading }: BiasReviewFormProps) {
  const { t } = useI18n();
  const [code, setCode] = useState("");
  const [programmingLanguage, setProgrammingLanguage] = useState("");
  const [productContext, setProductContext] = useState("");
  const [targetUsers, setTargetUsers] = useState("");
  const [provider, setProvider] = useState<"openai_codex_compatible" | "claude">("openai_codex_compatible");

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit({
      code: code.trim(),
      programmingLanguage: programmingLanguage.trim() || null,
      productContext: productContext.trim() || null,
      targetUsers: targetUsers.trim() || null,
      provider,
    });
  };

  return (
    <form className="review-form" onSubmit={handleSubmit} style={{ display: "grid", gap: "var(--space-md)" }}>
      <div>
        <label htmlFor="code" style={{ display: "block", marginBottom: "var(--space-xs)" }}>
          {t("Code")}
        </label>
        <textarea
          id="code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder={t("Paste code to review for cultural bias")}
          rows={12}
          maxLength={MAX_CODE_LENGTH}
          required
          disabled={isLoading}
          style={{ fontFamily: "var(--font-mono)", fontSize: "0.875rem" }}
        />
        <div style={{ fontSize: "0.75rem", color: "var(--text-tertiary)", marginTop: "var(--space-xs)" }}>
          {code.length} / {MAX_CODE_LENGTH.toLocaleString()}{" "}{t("characters")}</div>
      </div>

      <div>
        <label htmlFor="biasProvider" style={{ display: "block", marginBottom: "var(--space-xs)" }}>
          {t("Provider")}
        </label>
        <select
          id="biasProvider"
          value={provider}
          onChange={(e) => setProvider(e.target.value as "openai_codex_compatible" | "claude")}
          disabled={isLoading}
        >
          <option value="openai_codex_compatible">OpenAI / GPT</option>
          <option value="claude">Claude</option>
        </select>
        <div style={{ fontSize: "0.75rem", color: "var(--text-tertiary)", marginTop: "var(--space-xs)" }}>
          {t("Each provider uses its configured server-side endpoint.")}
        </div>
      </div>

      <div className="form-field-grid">
        <div>
          <label htmlFor="programmingLanguage" style={{ display: "block", marginBottom: "var(--space-xs)" }}>
            {t("Programming Language (optional)")}
          </label>
          <input
            type="text"
            id="programmingLanguage"
            value={programmingLanguage}
            onChange={(e) => setProgrammingLanguage(e.target.value)}
            placeholder={t("e.g., JavaScript, Python")}
            disabled={isLoading}
          />
        </div>

        <div>
          <label htmlFor="targetUsers" style={{ display: "block", marginBottom: "var(--space-xs)" }}>
            {t("Target Users (optional)")}
          </label>
          <input
            type="text"
            id="targetUsers"
            value={targetUsers}
            onChange={(e) => setTargetUsers(e.target.value)}
            placeholder={t("e.g., Global audience")}
            disabled={isLoading}
          />
        </div>
      </div>

      <div>
        <label htmlFor="productContext" style={{ display: "block", marginBottom: "var(--space-xs)" }}>
          {t("Product Context (optional)")}
        </label>
        <input
          type="text"
          id="productContext"
          value={productContext}
          onChange={(e) => setProductContext(e.target.value)}
          placeholder={t("e.g., E-commerce checkout flow")}
          disabled={isLoading}
        />
      </div>

      <button
        type="submit"
        disabled={isLoading || !code.trim()}
        style={{
          background: isLoading || !code.trim() ? "var(--surface-3)" : "var(--accent)",
          color: isLoading || !code.trim() ? "var(--text-tertiary)" : "var(--surface-0)",
          padding: "var(--space-sm) var(--space-xl)",
          borderRadius: "var(--radius-pill)",
          fontWeight: 600,
          cursor: isLoading || !code.trim() ? "not-allowed" : "pointer",
        }}
      >
        {t(isLoading ? "Reviewing..." : "Review Code")}
      </button>
    </form>
  );
}
