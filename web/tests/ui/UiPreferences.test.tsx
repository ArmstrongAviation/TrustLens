import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DisplayControls } from "@/components/DisplayControls";
import { UiPreferencesProvider } from "@/components/UiPreferences";

describe("language-only UI preferences", () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.theme;
    document.documentElement.lang = "en";
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    delete document.documentElement.dataset.theme;
  });

  it("removes a saved dark preference and a stale document theme", async () => {
    localStorage.setItem("trustlens_theme", '"dark"');
    document.documentElement.dataset.theme = "dark";

    render(<UiPreferencesProvider><DisplayControls /></UiPreferencesProvider>);

    await waitFor(() => expect(localStorage.getItem("trustlens_theme")).toBeNull());
    expect(document.documentElement).not.toHaveAttribute("data-theme");
  });

  it("restores the locale and exposes one language switch with updated labels", async () => {
    localStorage.setItem("trustlens_locale", '"zh"');
    const user = userEvent.setup();

    render(<UiPreferencesProvider><DisplayControls /></UiPreferencesProvider>);

    const switcher = await screen.findByRole("switch", { name: "切换为英文" });
    expect(document.documentElement.lang).toBe("zh-Hans");
    expect(screen.getAllByRole("switch")).toHaveLength(1);
    expect(switcher).toHaveTextContent("中文");
    expect(switcher).toHaveTextContent("EN");

    await user.click(switcher);

    expect(screen.getByRole("switch", { name: "Switch to Chinese" })).toHaveAttribute("aria-checked", "false");
    expect(document.documentElement.lang).toBe("en");
    expect(localStorage.getItem("trustlens_locale")).toBe('"en"');
  });

  it("tolerates unavailable browser storage while keeping the language switch usable", async () => {
    const storageError = new DOMException("Storage unavailable", "SecurityError");
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw storageError; });
    const removeItem = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => { throw storageError; });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw storageError; });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const user = userEvent.setup();

    render(<UiPreferencesProvider><DisplayControls /></UiPreferencesProvider>);

    expect(removeItem).toHaveBeenCalledWith("trustlens_theme");
    await user.click(screen.getByRole("switch", { name: "Switch to Chinese" }));
    expect(screen.getByRole("switch", { name: "切换为英文" })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("zh-Hans");
  });

  it("does not render a theme control", () => {
    render(<UiPreferencesProvider><DisplayControls /></UiPreferencesProvider>);

    expect(screen.queryByRole("switch", { name: /theme|主题/i })).not.toBeInTheDocument();
    expect(screen.queryByText("☾")).not.toBeInTheDocument();
    expect(screen.queryByText("☀")).not.toBeInTheDocument();
  });
});
