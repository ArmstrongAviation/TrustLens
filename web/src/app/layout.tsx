import type { Metadata } from "next";
import "./globals.css";
import { UiPreferencesProvider } from "@/components/UiPreferences";

export const metadata: Metadata = {
  title: "TrustLens | 立信审计台",
  description: "Evidence-oriented public-claim review and code cultural-bias review with traceable sources and explicit limits.",
};

export default function RootLayout({ children }: { children: React.ReactNode; }) {
  return (
    <html lang="en">
      <body><UiPreferencesProvider>{children}</UiPreferencesProvider></body>
    </html>
  );
}
