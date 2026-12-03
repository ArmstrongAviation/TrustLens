"use client";

import { useRef } from "react";
import { House, ScanText, CodeXml } from "lucide-react";
import { useI18n } from "./UiPreferences";

export type WorkspaceSection = "home" | "claim" | "bias";
const sections = ["home", "claim", "bias"] as const;
const labels = { home: "Home", claim: "Claim Lens", bias: "Code Lens" };
const icons = { home: House, claim: ScanText, bias: CodeXml };

export function WorkspaceNavigation({ active, onNavigate }: {
  active: WorkspaceSection;
  onNavigate: (section: WorkspaceSection) => void;
}) {
  const { t } = useI18n();
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  return <div className="workspace-tabs" role="tablist" aria-label={t("Workspace navigation")}>
    {sections.map((section, index) => {
      const Icon = icons[section];
      return <button key={section} type="button" id={`${section}-tab`} role="tab"
        ref={element => { refs.current[index] = element; }}
        aria-selected={active === section} aria-controls={`${section}-panel`}
        tabIndex={active === section ? 0 : -1}
        onClick={() => onNavigate(section)}
        onKeyDown={event => {
          let next: number;
          if (event.key === "ArrowRight") next = (index + 1) % sections.length;
          else if (event.key === "ArrowLeft") next = (index + sections.length - 1) % sections.length;
          else if (event.key === "Home") next = 0;
          else if (event.key === "End") next = sections.length - 1;
          else return;
          event.preventDefault();
          onNavigate(sections[next]!);
          refs.current[next]?.focus();
        }}>
        <Icon size={17} aria-hidden="true" />{t(labels[section])}
      </button>;
    })}
  </div>;
}
