/**
 * Retrieval demo: test the pipeline with real queries against built databases.
 */

import { retrieve } from "@/retrieval/orchestrator";
import { closeDbs } from "@/retrieval/dbLoader";

async function main() {
  console.log("=== TrustLens M3 Retrieval Demo ===\n");

  // Test 1: Chinese Civil Code Article 7 (诚信原则)
  console.log("1. Chinese Civil Code: 诚信原则 (good faith principle)");
  const result1 = await retrieve({
    query: "诚信原则",
    layer: "legal",
    limit: 3,
  });
  console.log(`   Found: ${result1.evidence.length} chunks`);
  console.log(`   Top result: ${result1.evidence[0]?.source_id} - ${result1.evidence[0]?.locator}`);
  console.log(`   BM25 score: ${result1.trace.bm25.top_score?.toFixed(4)}`);
  console.log(`   Curated: ${result1.evidence[0]?.curated ? "yes" : "no"}`);
  console.log(`   Text preview: ${result1.evidence[0]?.text.substring(0, 50)}...\n`);

  // Test 2: Chinese Advertising Law
  console.log("2. Chinese Advertising Law: 虚假广告 处罚");
  const result2 = await retrieve({
    query: "虚假广告 处罚",
    layer: "legal",
    limit: 3,
  });
  console.log(`   Found: ${result2.evidence.length} chunks`);
  console.log(`   Top result: ${result2.evidence[0]?.source_id} - ${result2.evidence[0]?.locator}`);
  console.log(`   Text preview: ${result2.evidence[0]?.text.substring(0, 50)}...\n`);

  // Test 3: US FTC Act
  console.log("3. US FTC Act: unfair methods of competition");
  const result3 = await retrieve({
    query: "unfair methods of competition",
    layer: "legal",
    limit: 3,
  });
  console.log(`   Found: ${result3.evidence.length} chunks`);
  console.log(`   Top result: ${result3.evidence[0]?.source_id} - ${result3.evidence[0]?.locator}`);
  console.log(`   Text preview: ${result3.evidence[0]?.text.substring(0, 80)}...\n`);

  // Test 4: EU GDPR
  console.log("4. EU GDPR: personal data processing consent");
  const result4 = await retrieve({
    query: "personal data processing consent",
    layer: "legal",
    limit: 3,
  });
  console.log(`   Found: ${result4.evidence.length} chunks`);
  console.log(`   Top result: ${result4.evidence[0]?.source_id} - ${result4.evidence[0]?.locator}`);
  console.log(`   Jurisdiction: ${result4.evidence[0]?.jurisdiction}\n`);

  // Test 5: Humanities query
  console.log("5. Humanities: civilization");
  const result5 = await retrieve({
    query: "civilization",
    layer: "humanities",
    limit: 3,
  });
  console.log(`   Found: ${result5.evidence.length} chunks`);
  console.log(`   Top result: ${result5.evidence[0]?.source_id}`);
  console.log(`   Layer: ${result5.evidence[0]?.layer}`);
  console.log(`   Text preview: ${result5.evidence[0]?.text.substring(0, 80)}...\n`);

  // Test 6: Jurisdiction filter (CN only)
  console.log("6. Jurisdiction filter: 诚信 (CN only)");
  const result6 = await retrieve({
    query: "诚信",
    layer: "legal",
    scope_filter: { jurisdictions: ["CN"] },
    limit: 5,
  });
  console.log(`   Found: ${result6.evidence.length} chunks`);
  console.log(`   All CN sources: ${result6.evidence.every((e) => e.source_id.startsWith("cn_"))}`);
  console.log(`   Sources: ${result6.evidence.map((e) => e.source_id.substring(0, 20)).join(", ")}\n`);

  // Test 7: Empty retrieval
  console.log("7. Empty retrieval: nonsense query");
  const result7 = await retrieve({
    query: "zzXXzz__nonexistent__zzXXzz",
    layer: "legal",
    limit: 5,
  });
  console.log(`   Found: ${result7.evidence.length} chunks`);
  console.log(`   Total candidates: ${result7.trace.bm25.total_candidates}\n`);

  console.log("=== Summary ===");
  console.log(`KB version: ${result1.trace.kb_version}`);
  console.log(`Built at: ${result1.trace.built_at}`);
  console.log(`All tests completed successfully.`);

  closeDbs();
}

main().catch((e) => {
  console.error("Demo failed:", e);
  process.exit(1);
});

