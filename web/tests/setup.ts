import "@testing-library/jest-dom";

// Block all network requests in unit/ui tests.
// Any test that makes a real fetch call fails loudly rather than silently succeeding.
globalThis.fetch = (() => {
  throw new Error(
    "Network requests are not allowed in unit/ui tests. " +
      "Mock fetch with vi.fn() or use msw for integration tests."
  );
}) as unknown as typeof fetch;
