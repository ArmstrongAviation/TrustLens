"use client";

import { useI18n } from "@/components/UiPreferences";

const MODEL_LABELS: Record<string, string> = {
  "claude-sonnet-5-5": "Claude 5.5 sonnet",
  "grok-4.7": "Grok 4.7",
  "gpt-6.1-sol": "GPT 6.1 solar",
};

export function ModelLabel({ model }: { model?: string | null; }) {
  const { t } = useI18n();
  if (!model) return null;
  return (
    <p style={{ marginTop: "var(--space-sm)", fontSize: "0.875rem", color: "var(--text-secondary)" }}>{t("Model used:")}{" "}{MODEL_LABELS[model] ?? model}
    </p>
  );
}
