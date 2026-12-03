import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DisclaimerModal } from "@/components/DisclaimerModal";

describe("DisclaimerModal", () => {
  it("renders when open with KB version", () => {
    render(
      <DisclaimerModal
        isOpen={true}
        kbVersion="legal_20240101_v1"
        kbBuiltAt="2024-01-01T00:00:00Z"
        onAccept={vi.fn()}
      />
    );

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText(/legal_20240101_v1/)).toBeInTheDocument();
    expect(screen.getByText(/Knowledge base built:/)).toBeInTheDocument();
  });

  it("shows knowledge-base-not-built state when version is null", () => {
    render(
      <DisclaimerModal
        isOpen={true}
        kbVersion={null}
        kbBuiltAt={null}
        onAccept={vi.fn()}
      />
    );

    expect(screen.getByText(/Knowledge base not built/)).toBeInTheDocument();
    expect(screen.getByText(/npm run data:ingest/)).toBeInTheDocument();
  });

  it("displays the exact full disclaimer text", () => {
    render(
      <DisclaimerModal
        isOpen={true}
        kbVersion="legal_20240101_v1"
        kbBuiltAt="2024-01-01T00:00:00Z"
        onAccept={vi.fn()}
      />
    );

    // Check for the main disclaimer text parts
    expect(screen.getByText(/This tool provides evidence-oriented research assistance, not legal advice/)).toBeInTheDocument();
    expect(screen.getByText(/Verify the current official source and consult qualified counsel before relying on any result/)).toBeInTheDocument();
  });

  it("calls onAccept when I understand button is clicked", async () => {
    const onAccept = vi.fn();
    const user = userEvent.setup();

    render(
      <DisclaimerModal
        isOpen={true}
        kbVersion="legal_20240101_v1"
        kbBuiltAt="2024-01-01T00:00:00Z"
        onAccept={onAccept}
      />
    );

    const button = screen.getByRole("button", { name: /I understand/i });
    await user.click(button);

    expect(onAccept).toHaveBeenCalledTimes(1);
  });

  it("prevents Escape key from dismissing modal", async () => {
    const onAccept = vi.fn();
    const user = userEvent.setup();

    render(
      <DisclaimerModal
        isOpen={true}
        kbVersion="legal_20240101_v1"
        kbBuiltAt="2024-01-01T00:00:00Z"
        onAccept={onAccept}
      />
    );

    await user.keyboard("{Escape}");

    // Modal should still be open, onAccept should not be called
    expect(onAccept).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("focuses the accept button when modal opens", () => {
    const { rerender } = render(
      <DisclaimerModal
        isOpen={false}
        kbVersion="legal_20240101_v1"
        kbBuiltAt="2024-01-01T00:00:00Z"
        onAccept={vi.fn()}
      />
    );

    rerender(
      <DisclaimerModal
        isOpen={true}
        kbVersion="legal_20240101_v1"
        kbBuiltAt="2024-01-01T00:00:00Z"
        onAccept={vi.fn()}
      />
    );

    const button = screen.getByRole("button", { name: /I understand/i });
    expect(button).toHaveFocus();
  });

  it("does not render when closed", () => {
    render(
      <DisclaimerModal
        isOpen={false}
        kbVersion="legal_20240101_v1"
        kbBuiltAt="2024-01-01T00:00:00Z"
        onAccept={vi.fn()}
      />
    );

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("states that materials are fixed snapshots", () => {
    render(
      <DisclaimerModal
        isOpen={true}
        kbVersion="legal_20240101_v1"
        kbBuiltAt="2024-01-01T00:00:00Z"
        onAccept={vi.fn()}
      />
    );

    expect(screen.getByText(/fixed snapshot/)).toBeInTheDocument();
    expect(screen.getByText(/not automatically current law/)).toBeInTheDocument();
  });
});
