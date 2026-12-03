"use client";

import { useI18n } from "./UiPreferences";

export function LanguageSwitch() {
  const { locale, setLocale } = useI18n();
  return (
    <button type="button" role="switch" className="language-switch" aria-checked={locale === "zh"}
      aria-label={locale === "en" ? "Switch to Chinese" : "切换为英文"}
      onClick={() => setLocale(locale === "en" ? "zh" : "en")}>
      <span aria-hidden="true" className={`language-option${locale === "zh" ? " is-active" : ""}`} lang="zh-Hans">中文</span>
      <span aria-hidden="true" className={`language-option${locale === "en" ? " is-active" : ""}`} lang="en">EN</span>
    </button>
  );
}

export function DisplayControls() {
  const { t } = useI18n();
  return (
    <div className="display-controls" role="group" aria-label={t("Language settings")}>
      <LanguageSwitch />
    </div>
  );
}
