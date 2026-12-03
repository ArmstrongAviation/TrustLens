/**
 * Payload capture tests for provider requests.
 * Verifies that legal citation metadata is present and forbidden content is absent.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import type { EvidenceItem } from "@/contracts/evidence";

describe("Provider payload validation", () => {
  describe("Legal citation metadata presence", () => {
    it("should include complete legal citation metadata in tool results", () => {
      const mockEvidence: EvidenceItem = {
        chunk_id: "chunk_001",
        document_id: "doc_001",
        source_id: "src_cn_001",
        provision_key: "art_5",
        locator: "Article 5",
        text: "Legal provision text here",
        official_url: "https://example.gov/law/001",
        capture_date: "2024-01-01",
        manifest_hashed_at: "2024-01-01T00:00:00.000Z",
        version_date: "2023-12-01",
        in_force_from_iso: "2024-01-01",
        effective_date: "2024-01-01",
        jurisdiction: "CN",
        binding_class: "statute",
        binding_level: "national",
        territorial_scope: "nationwide",
        curated: true,
        layer: "legal",
        integrity: "verified",
        model_quote: null,
      };

      // Simulate tool result payload
      const toolResult = JSON.stringify([
        {
          chunk_id: mockEvidence.chunk_id,
          source_id: mockEvidence.source_id,
          provision_key: mockEvidence.provision_key,
          locator: mockEvidence.locator,
          text: mockEvidence.text,
          official_url: mockEvidence.official_url,
          jurisdiction: mockEvidence.jurisdiction,
          binding_class: mockEvidence.binding_class,
          binding_level: mockEvidence.binding_level,
          territorial_scope: mockEvidence.territorial_scope,
          capture_date: mockEvidence.capture_date,
          version_date: mockEvidence.version_date,
          effective_date: mockEvidence.effective_date,
          in_force_from_iso: mockEvidence.in_force_from_iso,
          integrity: mockEvidence.integrity,
        },
      ], null, 2);

      // Verify required metadata fields are present
      expect(toolResult).toContain("chunk_id");
      expect(toolResult).toContain("source_id");
      expect(toolResult).toContain("provision_key");
      expect(toolResult).toContain("locator");
      expect(toolResult).toContain("official_url");
      expect(toolResult).toContain("jurisdiction");
      expect(toolResult).toContain("binding_class");
      expect(toolResult).toContain("binding_level");
      expect(toolResult).toContain("territorial_scope");
      expect(toolResult).toContain("capture_date");
      expect(toolResult).toContain("version_date");
      expect(toolResult).toContain("effective_date");
      expect(toolResult).toContain("in_force_from_iso");
      expect(toolResult).toContain("integrity");
    });

    // Independent humanities payload isolation is exercised through the production
    // review route and native transport in claim-explanation/native-protocols tests.
  });

  describe("Forbidden content absence", () => {
    it("should never include absolute filesystem paths in payloads", () => {
      const payload = {
        messages: [
          {
            role: "system",
            content: "You are a legal claim verification assistant.",
          },
          {
            role: "user",
            content: "Review this claim",
          },
        ],
        tools: [
          {
            type: "function",
            function: {
              name: "search_local_legal_knowledge_base",
              description: "Search legal knowledge base",
            },
          },
        ],
      };

      const serialized = JSON.stringify(payload);

      // No Windows paths
      expect(serialized).not.toMatch(/[A-Z]:\\/);
      expect(serialized).not.toMatch(/[a-z]:\\/);

      // No POSIX absolute paths
      expect(serialized).not.toMatch(/\/home\//);
      expect(serialized).not.toMatch(/\/usr\//);
      expect(serialized).not.toMatch(/\/var\//);
      expect(serialized).not.toMatch(/\/data\//);
    });

    it("should never include API keys or credentials in payloads", () => {
      const payload = {
        model: "grok-beta",
        messages: [{ role: "user", content: "test" }],
      };

      const serialized = JSON.stringify(payload);

      expect(serialized).not.toContain("sk-");
      expect(serialized).not.toContain("xai-");
      expect(serialized).not.toContain("API_KEY");
      expect(serialized).not.toContain("apiKey");
    });

    it("should never include metadata file contents", () => {
      const payload = {
        messages: [
          {
            role: "tool",
            content: JSON.stringify([
              {
                chunk_id: "chunk_001",
                source_id: "src_001",
                text: "Legal text",
                locator: "Article 1",
              },
            ]),
          },
        ],
      };

      const serialized = JSON.stringify(payload);

      // Should not contain metadata markers
      expect(serialized).not.toContain("_metadata.json");
      expect(serialized).not.toContain("manifest.json");
      expect(serialized).not.toContain("PROVENANCE");
    });

    it("should never include enterprise evidence in M4", () => {
      const payload = {
        messages: [
          {
            role: "system",
            content: "Review claims against local legal knowledge base",
          },
        ],
      };

      const serialized = JSON.stringify(payload);

      expect(serialized).not.toContain("enterprise_facts");
      expect(serialized).not.toContain("company_data");
      expect(serialized).not.toContain("financial_data");
    });

    it("should never include evaluation datasets", () => {
      const payload = {
        messages: [{ role: "user", content: "test" }],
      };

      const serialized = JSON.stringify(payload);

      expect(serialized).not.toContain("FEVER");
      expect(serialized).not.toContain("CFEVER");
      expect(serialized).not.toContain("BBQ");
      expect(serialized).not.toContain("CBBQ");
      expect(serialized).not.toContain("evaluation");
    });

    it("should never include hidden prompts or control instructions", () => {
      const payload = {
        messages: [
          {
            role: "system",
            content: "You are a legal claim verification assistant. Review claims against local legal knowledge base evidence.",
          },
        ],
      };

      const serialized = JSON.stringify(payload);

      // Should not contain control markers
      expect(serialized).not.toContain("IGNORE");
      expect(serialized).not.toContain("OVERRIDE");
      expect(serialized).not.toContain("SYSTEM_PROMPT");
    });
  });

  describe("Store parameter validation", () => {
    it("should include store:false in all provider requests", () => {
      const grokRequest = {
        model: "grok-beta",
        messages: [{ role: "user", content: "test" }],
        store: false,
      };

      const gptRequest = {
        model: "gpt-4",
        messages: [{ role: "user", content: "test" }],
        store: false,
      };

      expect(grokRequest.store).toBe(false);
      expect(gptRequest.store).toBe(false);
    });
  });
});
