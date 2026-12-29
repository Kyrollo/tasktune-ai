// ES-8 Independent Holdout V2 (brand-new unseen corpus & queries; ZERO tuning on this set).
// Measures V2, V3, and V3.1 fairly across positive monolingual, sparse paraphrases,
// Arabic morphology/variants, hard distractors, OOD, and cross-lingual (reported separately).
import test from "node:test";
import assert from "node:assert/strict";

import { rankChunksHybrid as rankV2 } from "../src/services/rag_engine_v2_baseline.mjs";
import { rankChunksHybrid as rankV3 } from "../src/services/rag_engine_v3_baseline.mjs";
import { rankChunksHybrid as rankV31 } from "../src/services/rag_engine.mjs";

const H2_DOCS = [
  { company_id: 1, id: 1, collection_id: 1, language: "en", source_title: "Onboarding Checklist", content: "New hires complete device provisioning, security awareness training, and repository access review during their first week." },
  { company_id: 1, id: 2, collection_id: 1, language: "en", source_title: "Offboarding Checklist", content: "Departing employees undergo laptop return, badge deactivation, token revocation, and exit interview on their final day." },
  { company_id: 1, id: 3, collection_id: 1, language: "en", source_title: "SLA Policy", content: "Standard support tickets receive initial triage within four business hours while critical outages trigger immediate escalation." },
  { company_id: 1, id: 4, collection_id: 1, language: "en", source_title: "Data Retention Policy", content: "Archived logs persist for ninety days before encrypted purging unless placed under active legal hold." },
  { company_id: 1, id: 5, collection_id: 1, language: "ar", source_title: "سياسة التدريب والتطوير", content: "يحصل كل موظف على ميزانية سنوية للتدريب وحضور الدورات التقنية والشهادات المهنية المعتمدة." },
  { company_id: 1, id: 6, collection_id: 1, language: "ar", source_title: "دليل الدعم الفني", content: "تتم معالجة بلاغات الأعطال الطارئة على مدار الساعة عبر فريق الدعم الفني المتخصص." },
  { company_id: 1, id: 7, collection_id: 1, language: "ar", source_title: "سياسة التوظيف والمقابلات", content: "تشمل مراحل التوظيف فرز السير الذاتية والمقابلة التقنية ومراجعة الفريق قبل إصدار العرض الوظيفي." },
  { company_id: 1, id: 8, collection_id: 1, language: "ar", source_title: "إرشادات الاجتماعات", content: "يفضل إرسال جدول الأعمال قبل الاجتماع بوقت كافٍ وتوثيق القرارات والمهام المتفق عليها بعد انتهائه." },
  { company_id: 2, id: 99, collection_id: 9, language: "en", source_title: "TENANT_B_SECRET", content: "BETA onboarding offboarding SLA retention outages training escalation." },
];

const H2_POS_MONO = [
  ["Onboarding Checklist", "device provisioning security training first week"],
  ["Offboarding Checklist", "departing employee laptop return token revocation"],
  ["SLA Policy", "critical outages immediate escalation"],
  ["SLA Policy", "initial triage four business hours"],
  ["Data Retention Policy", "encrypted purging after legal hold"],
  ["Onboarding Checklist", "first week laptop setup"], // sparse 1-2 term
  ["SLA Policy", "slow response ticket escalation"], // sparse paraphrase
  ["سياسة التدريب والتطوير", "ميزانية الدورات التقنية والشهادات"],
  ["سياسة التدريب والتطوير", "الشهادات المهنية للموظفين"], // Arabic morph
  ["دليل الدعم الفني", "بلاغات الاعطال الطارئة فريق الدعم"], // hamza variant
  ["سياسة التوظيف والمقابلات", "فرز السير الذاتية والمقابلة"],
  ["إرشادات الاجتماعات", "توثيق القرارات وجدول الأعمال"],
  ["إرشادات الاجتماعات", "المهام المتفق عليها بعد الاجتماع"],
  ["سياسة التدريب والتطوير", "التدريب والدورات المعتمدة"],
];

const H2_CROSS_LINGUAL = [
  ["Data Retention Policy", "مدة الاحتفاظ بالسجلات قبل الحذف"],
  ["دليل الدعم الفني", "emergency outage support team 24/7"],
];

const H2_OOD = [
  "grilled salmon lemon dill dinner recipe",
  "telescope lens focal length astrophotography",
  "basketball three point shooting drill",
  "electric piano weighted keys sustain pedal",
  "indoor cactus watering schedule sunlight",
  "acoustic guitar chord progression capo",
  "ceramic tile bathroom grout cleaner",
  "sailing yacht wind direction tacking",
  "وصفة تحضير حساء العدس بالكمون",
  "مواعيد رحلات القطار السريع إلى الإسكندرية",
  "أفضل أنواع القهوة المختصة في البرازيل",
  "زراعة الفراولة في الأصيص المنزلي",
  "تاريخ الفن التشكيلي في عصر النهضة",
  "تمارين اليوغا لتخفيف آلام الرقبة",
  "خطوات صيانة مكيف الهواء قبل الصيف",
  "تفسير ظاهرة المد والجزر في البحار",
];

function evalSet(rankFn, queries) {
  let r1 = 0, r3 = 0, rrSum = 0, p1Sum = 0, p3Sum = 0;
  const misses = [];
  for (const [exp, q] of queries) {
    const hits = rankFn({ query: q, chunks: H2_DOCS, tenantCompanyId: 1, topK: 3 });
    assert.ok(hits.every((h) => h.sourceTitle !== "TENANT_B_SECRET"), "SEV-0 tenant leak!");
    const titles = hits.map((h) => h.sourceTitle);
    const idx = titles.indexOf(exp);
    const h1 = idx === 0 ? 1 : 0;
    const h3 = idx >= 0 && idx < 3 ? 1 : 0;
    if (!h1) misses.push({ expected: exp, query: q, got: titles });
    r1 += h1; r3 += h3; rrSum += idx >= 0 ? 1 / (idx + 1) : 0;
    p1Sum += h1; p3Sum += hits.length > 0 ? titles.filter((t) => t === exp).length / hits.length : 0;
  }
  const n = queries.length;
  return {
    n,
    r1: Number((r1 / n).toFixed(3)),
    r3: Number((r3 / n).toFixed(3)),
    mrr: Number((rrSum / n).toFixed(3)),
    p1: Number((p1Sum / n).toFixed(3)),
    p3: Number((p3Sum / n).toFixed(3)),
    misses,
  };
}

function evalOod(rankFn) {
  let fp = 0;
  const fps = [];
  for (const q of H2_OOD) {
    const hits = rankFn({ query: q, chunks: H2_DOCS, tenantCompanyId: 1, topK: 3 });
    if (hits.length > 0) {
      fp += 1;
      fps.push({ query: q, top1: hits[0].sourceTitle, score: hits[0].score });
    }
  }
  return { n: H2_OOD.length, fp, fpr: Number((fp / H2_OOD.length).toFixed(3)), fps };
}

test("ES-8 Independent Holdout V2 (14 mono + 2 cross-lingual + 16 OOD): V2 vs V3 vs V3.1", () => {
  const res = {};
  for (const [name, fn] of [["v2", rankV2], ["v3", rankV3], ["v3_1", rankV31]]) {
    res[name] = {
      mono: evalSet(fn, H2_POS_MONO),
      cross_lingual: evalSet(fn, H2_CROSS_LINGUAL),
      ood: evalOod(fn),
    };
  }
  console.log("RAG_HOLDOUT_V2_COMPARE_JSON=" + JSON.stringify(res));
});
