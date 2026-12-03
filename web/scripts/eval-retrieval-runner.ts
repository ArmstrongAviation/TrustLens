/**
 * Server-side runner for retrieval queries.
 *
 * The evaluator deliberately imports the same orchestrator used by the web API.
 * The npm script runs with the project's established `react-server` condition;
 * it does not replace any retrieval implementation.
 */

import type {
  RetrievalRequest,
  RetrievalResult,
} from "../src/retrieval/orchestrator";

export async function runRetrievalQuery(
  request: RetrievalRequest
): Promise<RetrievalResult> {
  const { retrieve } = await import("../src/retrieval/orchestrator");
  return retrieve(request);
}
