import "server-only";

/**
 * Secret scanner for bias review submitted code.
 * Detects private keys, AWS, GitHub, OpenAI, xAI, Slack, Google tokens,
 * JWTs, password assignments, and credential URLs.
 *
 * M5: Raw submitted code, detected secret values, credentials, and unredacted
 * snippets must never be retained or logged.
 */

export interface SecretDetection {
  found: boolean;
  maskedFindings: Array<{
    type: string;
    line: number;
    masked: string;
  }>;
}

/**
 * Patterns for secret detection.
 * Each pattern must be specific enough to avoid false positives
 * but broad enough to catch real secrets.
 */
const SECRET_PATTERNS = [
  {
    type: "private_key",
    pattern: /-----BEGIN\s+(RSA|EC|OPENSSH|DSA|ENCRYPTED)?\s*PRIVATE KEY-----/i,
  },
  {
    type: "aws_access_key",
    pattern: /AKIA[0-9A-Z]{16}/,
  },
  {
    type: "github_token",
    pattern: /gh[ps]_[a-zA-Z0-9]{32,}/,
  },
  {
    type: "openai_key",
    pattern: /sk-[a-zA-Z0-9_-]{20,}/,
  },
  {
    type: "xai_key",
    pattern: /xai-[a-zA-Z0-9]{20,}/,
  },
  {
    type: "slack_token",
    pattern: /xox[baprs]-[a-zA-Z0-9-]{10,}/,
  },
  {
    type: "google_api_key",
    pattern: /AIza[0-9A-Za-z_-]{35}/,
  },
  {
    type: "jwt",
    pattern: /eyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}/,
  },
  {
    type: "password_assignment",
    pattern: /(?:password|passwd|pwd)\s*[=:]\s*["']([^"']{8,})["']/i,
  },
  {
    type: "credential_url",
    pattern: /https?:\/\/[^:]+:[^@]+@[^\s]+/,
  },
];

/**
 * Scan code for secrets and return masked findings.
 * Never returns the actual secret values or unmasked code.
 */
export function scanForSecrets(code: string): SecretDetection {
  const lines = code.split("\n");
  const findings: Array<{
    type: string;
    line: number;
    masked: string;
  }> = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;

    const lineNumber = i + 1;

    for (const { type, pattern } of SECRET_PATTERNS) {
      // Create a new regex instance to avoid state issues
      const regex = new RegExp(pattern.source, pattern.flags);

      if (regex.test(line)) {
        // Mask the line - show only first 10 chars and structure
        const masked =
          line.length > 10
            ? `${line.substring(0, 10)}... [${type} detected]`
            : `[${type} detected]`;

        findings.push({
          type,
          line: lineNumber,
          masked,
        });

        // Stop checking other patterns for this line
        break;
      }
    }
  }

  return {
    found: findings.length > 0,
    maskedFindings: findings,
  };
}

/** Non-credential sample values shared by the scanner self-check and unit tests.
 * Repeated filler is generated locally. These values cannot authenticate a request.
 */
export const syntheticSecretExamples = {
  aws: "AKIA" + "0".repeat(16),
  githubPersonal: "ghp_" + "X".repeat(32),
  githubInstallation: "ghs_" + "X".repeat(32),
  openai: "sk-" + "test".repeat(6),
  openaiProject: "sk-proj-" + "test".repeat(6),
  xai: "xai-" + "test".repeat(6),
  slackBot: "xoxb-classroom-test-only",
  slackUser: "xoxp-classroom-test-only",
  google: "AIza" + "0".repeat(35),
  jwt: ["eyJ" + "X".repeat(14), "testPayloadOnly", "notASignature"].join("."),
};

/**
 * Validate that the scanner catches known secret patterns.
 * Used for testing only.
 */
export function validateSecretPatterns(): boolean {
  const testCases = [
    { pattern: syntheticSecretExamples.aws, type: "aws_access_key" },
    { pattern: syntheticSecretExamples.githubPersonal, type: "github_token" },
    { pattern: syntheticSecretExamples.openai, type: "openai_key" },
    { pattern: syntheticSecretExamples.xai, type: "xai_key" },
    { pattern: syntheticSecretExamples.slackBot, type: "slack_token" },
    { pattern: syntheticSecretExamples.google, type: "google_api_key" },
    { pattern: syntheticSecretExamples.jwt, type: "jwt" },
    { pattern: 'password = "SuperSecret123"', type: "password_assignment" },
    { pattern: "https://user:pass123@api.example.com/endpoint", type: "credential_url" },
    { pattern: "-----BEGIN RSA PRIVATE KEY-----", type: "private_key" },
  ];

  for (const { pattern, type } of testCases) {
    const result = scanForSecrets(pattern);
    if (!result.found) {
      const errorMsg = `Failed to detect ${type}: ${pattern}`;
      if (typeof console !== 'undefined' && console.error) {
        console.error(errorMsg);
      }
      return false;
    }
  }

  return true;
}
