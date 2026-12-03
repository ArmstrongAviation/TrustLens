import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ArchitectureGallery } from "@/components/ArchitectureGallery";
import { UiPreferencesProvider } from "@/components/UiPreferences";

afterEach(() => { cleanup(); localStorage.clear(); document.body.style.overflow = ""; });

describe("ArchitectureGallery", () => {
  it.each([
    ["en", "System architecture", "Knowledge base architecture", "/architecture/system-en.png", "/architecture/knowledge-base-en.png"],
    ["zh", "系统架构", "知识库结构", "/architecture/system-zh.png", "/architecture/knowledge-base-zh.png"],
  ])("uses the exact %s assets and preserves each diagram's proportions", async (locale, title, kbTitle, source, kbSource) => {
    localStorage.setItem("trustlens_locale", JSON.stringify(locale));
    render(<UiPreferencesProvider><ArchitectureGallery /></UiPreferencesProvider>);
    const image = await screen.findByRole("img", { name: title });
    // Next Image reassigns img.src for onError support; compare the resolved URL.
    expect((image as HTMLImageElement).src).toBe(new URL(source, window.location.href).href);
    const kb = screen.getByRole("region", { name: kbTitle });
    const kbImage = within(kb).getByRole("img", { name: kbTitle });
    expect((kbImage as HTMLImageElement).src).toBe(new URL(kbSource, window.location.href).href);
    expect(kbImage).toHaveAttribute("width", "3200");
    expect(kbImage).toHaveAttribute("height", "1800");
    expect(image).toHaveAttribute("width", "3600");
    expect(image).toHaveAttribute("height", "2550");
    expect(within(kb).getByRole("button")).toBeEnabled();
    expect(screen.queryByText(/Image coming later|图片待补充/)).not.toBeInTheDocument();
  });

  it("opens the KB viewer with its own title, image ratio and focus restoration", async () => {
    const user = userEvent.setup();
    render(<ArchitectureGallery />);
    const kb = screen.getByRole("region", { name: "Knowledge base architecture" });
    const trigger = within(kb).getByRole("button", { name: "Enlarge diagram" });
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Knowledge base architecture" });
    const image = within(dialog).getByRole("img", { name: "Knowledge base architecture" });
    expect((image as HTMLImageElement).src).toBe(new URL("/architecture/knowledge-base-en.png", window.location.href).href);
    expect(image).toHaveAttribute("width", "3200");
    expect(image).toHaveAttribute("height", "1800");
    await user.click(within(dialog).getByRole("button", { name: "Zoom in" }));
    expect(within(dialog).getByLabelText("Diagram zoom")).toHaveTextContent("150%");
    await user.keyboard("{Escape}");
    expect(trigger).toHaveFocus();
  });

  it("opens by keyboard, traps focus, closes by Escape and restores the exact trigger", async () => {
    const user = userEvent.setup();
    document.body.style.overflow = "clip";
    const { container } = render(<ArchitectureGallery />);
    const system = screen.getByRole("region", { name: "System architecture" });
    const trigger = within(system).getByRole("button", { name: "Enlarge diagram" });
    trigger.focus();
    await user.keyboard("{Enter}");
    const dialog = screen.getByRole("dialog", { name: "System architecture" });
    const close = within(dialog).getByRole("button", { name: "Close diagram" });
    expect(close).toHaveFocus();
    expect(container).toHaveAttribute("inert");
    expect(document.body.style.overflow).toBe("hidden");
    await user.tab({ shift: true });
    expect(within(dialog).getByRole("region", { name: "Diagram viewport" })).toHaveFocus();
    await user.tab();
    expect(close).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(container).not.toHaveAttribute("inert");
    expect(document.body.style.overflow).toBe("clip");
  });

  it("changes actual image size with bounded zoom and resets to fit", async () => {
    const user = userEvent.setup();
    render(<ArchitectureGallery />);
    await user.click(within(screen.getByRole("region", { name: "System architecture" })).getByRole("button", { name: "Enlarge diagram" }));
    const dialog = screen.getByRole("dialog");
    const zoomIn = within(dialog).getByRole("button", { name: "Zoom in" });
    const zoomOut = within(dialog).getByRole("button", { name: "Zoom out" });
    const stage = within(dialog).getByRole("img").parentElement!;
    const fitWidth = parseFloat(stage.style.width);
    expect(fitWidth).toBeGreaterThan(0);
    expect(zoomOut).toBeDisabled();
    await user.click(zoomIn);
    expect(parseFloat(stage.style.width)).toBeGreaterThan(fitWidth);
    expect(within(dialog).getByLabelText("Diagram zoom")).not.toHaveTextContent("100%");
    for (let i = 0; i < 40; i++) await user.click(zoomIn);
    expect(zoomIn).toBeDisabled();
    const maxWidth = stage.style.width;
    await user.click(zoomIn);
    expect(stage.style.width).toBe(maxWidth);
    await user.click(within(dialog).getByRole("button", { name: "Fit diagram" }));
    expect(parseFloat(stage.style.width)).toBe(fitWidth);
    expect(within(dialog).getByLabelText("Diagram zoom")).toHaveTextContent("100%");
    expect(zoomOut).toBeDisabled();
  });

  it("closes on button and backdrop without closing on the image", async () => {
    const user = userEvent.setup();
    render(<ArchitectureGallery />);
    const trigger = within(screen.getByRole("region", { name: "System architecture" })).getByRole("button", { name: "Enlarge diagram" });
    await user.click(trigger);
    await user.click(within(screen.getByRole("dialog")).getByRole("img"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close diagram" }));
    expect(trigger).toHaveFocus();
    await user.click(trigger);
    fireEvent.click(screen.getByRole("dialog").parentElement!);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("closes while suspended and does not reopen when suspension ends", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ArchitectureGallery />);
    await user.click(within(screen.getByRole("region", { name: "System architecture" })).getByRole("button", { name: "Enlarge diagram" }));
    rerender(<ArchitectureGallery suspended />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.body.style.overflow).toBe("");
    await user.click(within(screen.getByRole("region", { name: "System architecture" })).getByRole("button", { name: "Enlarge diagram" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    rerender(<ArchitectureGallery suspended={false} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("exposes a readable image-load failure in the gallery and viewer", async () => {
    const user = userEvent.setup();
    render(<ArchitectureGallery />);
    fireEvent.error(within(screen.getByRole("region", { name: "System architecture" })).getByRole("img"));
    expect(screen.getByRole("alert")).toHaveTextContent("The diagram could not be loaded. Please try again later.");
    await user.click(within(screen.getByRole("region", { name: "System architecture" })).getByRole("button", { name: "Enlarge diagram" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.error(within(dialog).getByRole("img"));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("The diagram could not be loaded. Please try again later.");
  });
});
