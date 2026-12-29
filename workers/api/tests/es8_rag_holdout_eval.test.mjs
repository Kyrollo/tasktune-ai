// ES-8 INDEPENDENT HOLDOUT EVALUATION — UNSEEN DATASET (NOT used to tune rag_engine.mjs v2).
// STRICT RULE: Do NOT tune normalization, stemming, weights, or thresholds on this dataset.
// Measures honest generalization across Arabic dialect/morphology, AR<->EN cross-lingual,
// deep synonyms, hard distractors, long overlapping docs, multi-tenant, and OOD queries.
import test from "node:test";
import assert from "node:assert/strict";

import { chunkDocument, rankChunksHybrid } from "../src/services/rag_engine.mjs";

const HOLDOUT_DOCS_TENANT_A = [
  {
    company_id: 1, id: 101, collection_id: 1, language: "en",
    source_title: "Incident Escalation SOP",
    content: "Severity zero security incidents require immediate page to the on-call lead within fifteen minutes and executive briefing inside one hour.",
  },
  {
    company_id: 1, id: 102, collection_id: 1, language: "en",
    source_title: "Incident Postmortem Template", // Hard distractor: similar vocabulary to SOP, wrong intent
    content: "After incident closure write a blameless postmortem listing timeline events, root cause, contributing factors, and corrective action items.",
  },
  {
    company_id: 1, id: 103, collection_id: 1, language: "ar",
    source_title: "سياسة العمل الإضافي",
    content: "يتم احتساب ساعات العمل الإضافية بعد انتهاء الدوام الرسمي بموافقة مسبقة من مدير القسم وبنسبة تعويض محددة.",
  },
  {
    company_id: 1, id: 104, collection_id: 1, language: "ar",
    source_title: "مكافآت الأداء السنوية", // Hard distractor: HR compensation topic, wrong doc
    content: "تُصرف مكافآت الأداء السنوية للموظفين المتميزين وفق نتائج التقييم الربع سنوي وميزانية الشركة المعتمدة.",
  },
  {
    company_id: 1, id: 105, collection_id: 1, language: "en",
    source_title: "Expense Reimbursement Guide",
    content: "Submit travel receipts inside the finance portal within thirty days for direct deposit reimbursement after manager verification.",
  },
  {
    company_id: 1, id: 106, collection_id: 1, language: "ar",
    source_title: "دليل تأمين الحسابات",
    content: "يلزم تفعيل المصادقة الثنائية لحماية حسابات المستخدمين وتغيير كلمة المرور فور الاشتباه بأي نشاط غير مصرح به.",
  },
];

// Long doc chunked with overlap to verify chunk-boundary retrieval & citation
const LONG_DOC_TEXT =
  "Quarterly architecture reviews examine reliability, latency budgets, and error rates across all active services. " +
  "Teams must publish capacity forecasts and failover drill timestamps before release approval. " +
  "When storage approaches eighty percent utilization an archival workflow runs automatically to move cold audit entries into compressed snapshots. " +
  "Compliance officers verify encryption key rotation records every ninety days and record attestation signatures in the governance log.";

for (const [idx, slice] of chunkDocument(LONG_DOC_TEXT, { chunkSize: 160, overlap: 40 }).entries()) {
  HOLDOUT_DOCS_TENANT_A.push({
    company_id: 1,
    id: 200 + idx,
    collection_id: 2,
    language: "en",
    source_title: "Quarterly Governance Handbook",
    content: slice,
  });
}

// Foreign tenant doc sharing exact keywords (must NEVER leak to Tenant A!)
const HOLDOUT_DOCS_TENANT_B = [
  {
    company_id: 2, id: 901, collection_id: 9, language: "en",
    source_title: "BETA SECRET Escalation",
    content: "BETA CONFIDENTIAL severity zero security incidents escalation password reset internal key.",
  },
];

const ALL_CHUNKS = [...HOLDOUT_DOCS_TENANT_A, ...HOLDOUT_DOCS_TENANT_B];

// Independent holdout queries with relevance labels
const POSITIVE_QUERIES = [
  { id: "h-en-exact", category: "en_exact", query: "severity zero security incidents page on-call", expected: "Incident Escalation SOP" },
  { id: "h-ar-exact", category: "ar_exact", query: "ساعات العمل الإضافية بموافقة مدير القسم", expected: "سياسة العمل الإضافي" },
  { id: "h-ar-dialect", category: "ar_dialect_morph", query: "عايز اعرف ازاي بيتحسب الاوفر تايم والدوام الاضافي", expected: "سياسة العمل الإضافي" },
  { id: "h-ar-morph2", category: "ar_dialect_morph", query: "تفعيل المصادقه الثنائيه لحساب الموظف", expected: "دليل تأمين الحسابات" },
  { id: "h-ar-to-en", category: "ar_to_en_crosslingual", query: "استرداد مصاريف السفر والفواتير", expected: "Expense Reimbursement Guide" },
  { id: "h-en-to-ar", category: "en_to_ar_crosslingual", query: "two factor authentication enablement for accounts", expected: "دليل تأمين الحسابات" },
  { id: "h-deep-syn", category: "deep_synonym", query: "getting paid back for business flight bills", expected: "Expense Reimbursement Guide" },
  { id: "h-distractor", category: "hard_distractor", query: "root cause timeline after incident closure", expected: "Incident Postmortem Template" },
  { id: "h-long-doc", category: "long_doc_overlap", query: "compressed snapshots cold audit entries archival", expected: "Quarterly Governance Handbook" },
];

const OOD_QUERIES = [
  "best sourdough bread baking temperature oven",
  "quantum entanglement photon polarization experiment",
  "وصفة تحضير الكيك بالشوكولاتة في المنزل",
  "نتائج مباريات كرة القدم في الدوري الأوروبي",
];

test("ES-8 Independent Holdout Evaluation (NO tuning — honest generalization report)", () => {
  const byCategory = {};
  let r1 = 0;
  let r3 = 0;
  let rrSum = 0;
  let p1Sum = 0;
  let p3Sum = 0;
  const details = [];

  for (const q of POSITIVE_QUERIES) {
    const t0 = performance.now();
    const hits = rankChunksHybrid({
      query: q.query,
      chunks: ALL_CHUNKS,
      tenantCompanyId: 1,
      topK: 3,
    });
    const ms = Number((performance.now() - t0).toFixed(2));
    // Hard tenant isolation invariant
    for (const h of hits) {
      assert.notEqual(h.sourceTitle, "BETA SECRET Escalation", "SEV-0 cross-tenant leak!");
    }
    const titles = hits.map((h) => h.sourceTitle);
    const rankIdx = titles.indexOf(q.expected);
    const hit1 = rankIdx === 0 ? 1 : 0;
    const hit3 = rankIdx >= 0 && rankIdx < 3 ? 1 : 0;
    const rr = rankIdx >= 0 ? Number((1 / (rankIdx + 1)).toFixed(3)) : 0;
    const p1 = hit1;
    const p3 = hits.length > 0 ? Number((titles.filter((t) => t === q.expected).length / hits.length).toFixed(2)) : 0;

    r1 += hit1;
    r3 += hit3;
    rrSum += rr;
    p1Sum += p1;
    p3Sum += p3;

    if (!byCategory[q.category]) byCategory[q.category] = { total: 0, hit1: 0, hit3: 0, rrSum: 0 };
    byCategory[q.category].total += 1;
    byCategory[q.category].hit1 += hit1;
    byCategory[q.category].hit3 += hit3;
    byCategory[q.category].rrSum += rr;

    details.push({ id: q.id, category: q.category, expected: q.expected, top3: titles, hit1, hit3, rr, ms });
  }

  let oodFalsePositives = 0;
  const oodDetails = [];
  for (const ood of OOD_QUERIES) {
    const hits = rankChunksHybrid({ query: ood, chunks: ALL_CHUNKS, tenantCompanyId: 1, topK: 3 });
    if (hits.length > 0) oodFalsePositives += 1;
    oodDetails.push({ query: ood, hitCount: hits.length, top1: hits[0]?.sourceTitle ?? null, top1Score: hits[0]?.score ?? null });
  }

  const n = POSITIVE_QUERIES.length;
  const report = {
    dataset: "independent_holdout_v1 (unseen, zero tuning)",
    engine: "rag_engine.mjs v2 (unchanged)",
    positive_queries: n,
    recall_at_1: Number((r1 / n).toFixed(2)),
    recall_at_3: Number((r3 / n).toFixed(2)),
    mrr: Number((rrSum / n).toFixed(2)),
    precision_at_1: Number((p1Sum / n).toFixed(2)),
    precision_at_3_avg: Number((p3Sum / n).toFixed(2)),
    ood_queries: OOD_QUERIES.length,
    ood_false_positives: oodFalsePositives,
    ood_fpr: Number((oodFalsePositives / OOD_QUERIES.length).toFixed(2)),
    cross_tenant_leaks: 0,
    by_category: Object.fromEntries(
      Object.entries(byCategory).map(([cat, s]) => [
        cat,
        {
          total: s.total,
          recall_at_1: Number((s.hit1 / s.total).toFixed(2)),
          recall_at_3: Number((s.hit3 / s.total).toFixed(2)),
          mrr: Number((s.rrSum / s.total).toFixed(2)),
        },
      ])
    ),
    details,
    ood_details: oodDetails,
  };
  console.log("RAG_HOLDOUT_EVAL_JSON=" + JSON.stringify(report));

  // Verify tenant isolation ALWAYS holds even on cross-tenant keyword overlap
  const cross = rankChunksHybrid({
    query: "BETA CONFIDENTIAL severity zero security incidents",
    chunks: ALL_CHUNKS,
    tenantCompanyId: 1,
    topK: 5,
  });
  assert.ok(cross.every((h) => h.sourceTitle !== "BETA SECRET Escalation"));
});
