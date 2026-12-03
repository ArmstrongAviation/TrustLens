/**
 * Secret scanner tests for M5 bias review.
 * Verifies detection of private keys, AWS, GitHub, OpenAI, xAI, Slack,
 * Google tokens, JWTs, password assignments, and credential URLs.
 */

import { describe, it, expect } from "vitest";
import { scanForSecrets, syntheticSecretExamples } from "@/review/secretScanner";

describe("Secret scanner", () => {
  describe("Private keys", () => {
    it("detects RSA private key headers", () => {
      const code = `-----BEGIN RSA PRIVATE KEY-----
CLASSROOM FIXTURE ONLY
-----END RSA PRIVATE KEY-----`;

      const result = scanForSecrets(code);

      expect(result.found).toBe(true);
      expect(result.maskedFindings.length).toBeGreaterThan(0);
      expect(result.maskedFindings[0]!.type).toBe("private_key");
      expect(result.maskedFindings[0]!.line).toBe(1);
      expect(result.maskedFindings[0]!.masked).toContain("private_key detected");
    });

    it("detects EC private key headers", () => {
      const code = "-----BEGIN EC PRIVATE KEY-----";
      const result = scanForSecrets(code);

      expect(result.found).toBe(true);
      expect(result.maskedFindings[0]!.type).toBe("private_key");
    });

    it("detects OPENSSH private key headers", () => {
      const code = "-----BEGIN OPENSSH PRIVATE KEY-----";
      const result = scanForSecrets(code);

      expect(result.found).toBe(true);
      expect(result.maskedFindings[0]!.type).toBe("private_key");
    });
  });

  describe("AWS credentials", () => {
    it("detects AWS access keys", () => {
      const code = `aws_access_key = "${syntheticSecretExamples.aws}"`;
      const result = scanForSecrets(code);

      expect(result.found).toBe(true);
      expect(result.maskedFindings[0]!.type).toBe("aws_access_key");
      expect(result.maskedFindings[0]!.line).toBe(1);
    });

    it("detects AWS keys in configuration files", () => {
      const code = `{
  "accessKeyId": "${syntheticSecretExamples.aws}",
  "secretAccessKey": "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"
}`;
      const result = scanForSecrets(code);

      expect(result.found).toBe(true);
      const awsFindings = result.maskedFindings.filter((f) => f.type === "aws_access_key");
      expect(awsFindings.length).toBeGreaterThan(0);
    });
  });

  describe("GitHub tokens", () => {
    it("detects GitHub personal access tokens", () => {
      const code = `GITHUB_TOKEN = "${syntheticSecretExamples.githubPersonal}"`;
      const result = scanForSecrets(code);

      expect(result.found).toBe(true);
      expect(result.maskedFindings[0]!.type).toBe("github_token");
    });

    it("detects GitHub app tokens", () => {
      const code = `token = "${syntheticSecretExamples.githubInstallation}"`;
      const result = scanForSecrets(code);

      expect(result.found).toBe(true);
      expect(result.maskedFindings[0]!.type).toBe("github_token");
    });
  });

  describe("OpenAI keys", () => {
    it("detects OpenAI API keys", () => {
      const code = `OPENAI_API_KEY = "${syntheticSecretExamples.openai}"`;
      const result = scanForSecrets(code);

      expect(result.found).toBe(true);
      expect(result.maskedFindings[0]!.type).toBe("openai_key");
    });

    it("detects OpenAI keys in environment variables", () => {
      const code = `export OPENAI_API_KEY="${syntheticSecretExamples.openaiProject}"`;
      const result = scanForSecrets(code);

      expect(result.found).toBe(true);
    });
  });

  describe("xAI keys", () => {
    it("detects xAI API keys", () => {
      const code = `XAI_API_KEY = "${syntheticSecretExamples.xai}"`;
      const result = scanForSecrets(code);

      expect(result.found).toBe(true);
      expect(result.maskedFindings[0]!.type).toBe("xai_key");
    });
  });

  describe("Slack tokens", () => {
    it("detects Slack bot tokens", () => {
      const code = `SLACK_TOKEN = "${syntheticSecretExamples.slackBot}"`;
      const result = scanForSecrets(code);

      expect(result.found).toBe(true);
      expect(result.maskedFindings[0]!.type).toBe("slack_token");
    });

    it("detects Slack user tokens", () => {
      const code = `token = "${syntheticSecretExamples.slackUser}"`;
      const result = scanForSecrets(code);

      expect(result.found).toBe(true);
      expect(result.maskedFindings[0]!.type).toBe("slack_token");
    });
  });

  describe("Google API keys", () => {
    it("detects Google API keys", () => {
      const code = `const GOOGLE_API_KEY = "${syntheticSecretExamples.google}"`;
      const result = scanForSecrets(code);

      expect(result.found).toBe(true);
      expect(result.maskedFindings[0]!.type).toBe("google_api_key");
    });
  });

  describe("JWT tokens", () => {
    it("detects JWT tokens", () => {
      const code = `const token = "${syntheticSecretExamples.jwt}"`;
      const result = scanForSecrets(code);

      expect(result.found).toBe(true);
      expect(result.maskedFindings[0]!.type).toBe("jwt");
    });
  });

  describe("Password assignments", () => {
    it("detects password assignments with double quotes", () => {
      const code = 'password = "SuperSecret123"';
      const result = scanForSecrets(code);

      expect(result.found).toBe(true);
      expect(result.maskedFindings[0]!.type).toBe("password_assignment");
    });

    it("detects password assignments with single quotes", () => {
      const code = "const pwd = 'MyPassword123'";
      const result = scanForSecrets(code);

      expect(result.found).toBe(true);
      expect(result.maskedFindings[0]!.type).toBe("password_assignment");
    });

    it("detects passwd assignments", () => {
      const code = 'passwd: "SecretPass456"';
      const result = scanForSecrets(code);

      expect(result.found).toBe(true);
    });
  });

  describe("Credential URLs", () => {
    it("detects URLs with embedded credentials", () => {
      const code = 'const url = "https://user:password123@api.example.com/endpoint"';
      const result = scanForSecrets(code);

      expect(result.found).toBe(true);
      expect(result.maskedFindings[0]!.type).toBe("credential_url");
    });

    it("detects http URLs with credentials", () => {
      const code = 'db_url = "http://admin:secret@localhost:5432/db"';
      const result = scanForSecrets(code);

      expect(result.found).toBe(true);
      expect(result.maskedFindings[0]!.type).toBe("credential_url");
    });
  });

  describe("Masking behavior", () => {
    it("masks detected secrets and never returns actual values", () => {
      const code = `const secret = "${syntheticSecretExamples.openai}"`;
      const result = scanForSecrets(code);

      expect(result.found).toBe(true);
      const finding = result.maskedFindings[0]!;

      // Should NOT contain the actual secret
      expect(finding.masked).not.toContain(syntheticSecretExamples.openai);

      // Should show masked format
      expect(finding.masked).toContain("openai_key detected");
      expect(finding.masked.length).toBeLessThan(code.length);
    });

    it("reports correct line numbers", () => {
      const code = `line 1
line 2
const key = "${syntheticSecretExamples.aws}"
line 4`;
      const result = scanForSecrets(code);

      expect(result.found).toBe(true);
      expect(result.maskedFindings[0]!.line).toBe(3);
    });

    it("stops at first secret per line", () => {
      const code = `const x = "${syntheticSecretExamples.aws}"; const y = "${syntheticSecretExamples.githubPersonal}"`;
      const result = scanForSecrets(code);

      expect(result.found).toBe(true);
      // Should only report one finding per line (stops at first match)
      expect(result.maskedFindings.length).toBe(1);
    });
  });

  describe("Clean code", () => {
    it("returns no findings for clean code", () => {
      const code = `function calculateTotal(items) {
  return items.reduce((sum, item) => sum + item.price, 0);
}`;
      const result = scanForSecrets(code);

      expect(result.found).toBe(false);
      expect(result.maskedFindings.length).toBe(0);
    });

    it("does not flag short strings as secrets", () => {
      const code = `const config = {
  apiUrl: "https://api.example.com",
  timeout: 5000,
  retries: 3
}`;
      const result = scanForSecrets(code);

      expect(result.found).toBe(false);
    });
  });

  describe("Multiple secrets", () => {
    it("detects multiple secrets in different lines", () => {
      const code = `const awsKey = "${syntheticSecretExamples.aws}"
const githubToken = "${syntheticSecretExamples.githubPersonal}"
const openaiKey = "${syntheticSecretExamples.openai}"`;

      const result = scanForSecrets(code);

      expect(result.found).toBe(true);
      expect(result.maskedFindings.length).toBe(3);
      expect(result.maskedFindings[0]!.line).toBe(1);
      expect(result.maskedFindings[1]!.line).toBe(2);
      expect(result.maskedFindings[2]!.line).toBe(3);
    });
  });
});
