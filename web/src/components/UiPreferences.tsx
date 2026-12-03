"use client";

import { createContext, useContext, useEffect, type ReactNode } from "react";
import { useLocalStorage } from "@/hooks/useLocalStorage";
import zh from "@/i18n/zh.json";

type Locale = "en" | "zh";
const translations: Record<string, string> = zh;
const UiContext = createContext({
  locale: "en" as Locale,
  setLocale: (_locale: Locale) => { },
  t: (english: string) => english,
});

export function UiPreferencesProvider({ children }: { children: ReactNode; }) {
  const [savedLocale, setLocale] = useLocalStorage<Locale>("trustlens_locale", "en");
  const locale = savedLocale === "zh" ? "zh" : "en";

  useEffect(() => {
    document.documentElement.lang = locale === "zh" ? "zh-Hans" : "en";
  }, [locale]);

  useEffect(() => {
    document.documentElement.removeAttribute("data-theme");
    try {
      window.localStorage.removeItem("trustlens_theme");
    } catch {
      // Storage can be unavailable in privacy-restricted browser contexts.
    }
  }, []);

  const t = (english: string) => locale === "zh" ? translations[english] ?? english : english;
  return <UiContext.Provider value={{ locale, setLocale, t }}>{children}</UiContext.Provider>;
}

export function useI18n() {
  return useContext(UiContext);
}
