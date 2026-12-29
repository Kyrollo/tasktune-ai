// ES-8 Separate Development Dataset (50+ relevant + 50+ OOD queries) for V2 vs V3 comparison.
// Strictly separate from Holdout V1 (which is NEVER used for tuning).
import test from "node:test";
import assert from "node:assert/strict";

import { rankChunksHybrid as rankV2 } from "../src/services/rag_engine_v2_baseline.mjs";
import { rankChunksHybrid as rankV3 } from "../src/services/rag_engine.mjs";

const DEV_DOCS = [
  { company_id: 1, id: 1, collection_id: 1, language: "en", source_title: "Auth Policy", content: "User authentication uses BCrypt cost eleven password hashing and short-lived HS256 JWT tokens with refresh rotation." },
  { company_id: 1, id: 2, collection_id: 1, language: "en", source_title: "Backup Runbook", content: "Daily automated database backups retain seven days of point-in-time recovery bookmarks and require quarterly restore drills." },
  { company_id: 1, id: 3, collection_id: 1, language: "en", source_title: "API Rate Limits", content: "Per-tenant Durable Object rate limiters enforce fair usage quotas and return HTTP 429 when burst ceilings are exceeded." },
  { company_id: 1, id: 4, collection_id: 1, language: "en", source_title: "Deploy Strategy", content: "Zero-downtime releases use expand-and-contract schema migrations with instant version rollback on failed smoke checks." },
  { company_id: 1, id: 5, collection_id: 1, language: "en", source_title: "Secrets Handling", content: "Provider API keys are encrypted at rest with AES-GCM v2 keyrings and redacted from application logs and error responses." },
  { company_id: 1, id: 6, collection_id: 1, language: "ar", source_title: "سياسة الحضور والانصراف", content: "يسجل الموظفون الحضور والانصراف يومياً عبر النظام ويتم اعتماد ساعات العمل المتأخرة من المشرف المباشر." },
  { company_id: 1, id: 7, collection_id: 1, language: "ar", source_title: "دليل إدارة المهام", content: "يتم تقسيم المشاريع الكبيرة إلى مهام فرعية واضحة مع تحديد الأولوية وتاريخ الاستحقاق والمسؤول عن التنفيذ." },
  { company_id: 1, id: 8, collection_id: 1, language: "ar", source_title: "سياسة حماية البيانات", content: "يحظر مشاركة بيانات الشركات أو مفاتيح الربط البرمجي خارج نطاق المستأجر المصرح له ويتم تسجيل كل محاولة وصول." },
  { company_id: 1, id: 9, collection_id: 1, language: "ar", source_title: "إجراءات المراجعة الداخلية", content: "تخضع طلبات الصرف والموافقات المالية لمراجعة مزدوجة من مدير الحسابات قبل اعتماد الدفع النهائي." },
  { company_id: 1, id: 10, collection_id: 1, language: "ar", source_title: "دليل الإشعارات والتنبيهات", content: "ترسل التنبيهات الفورية عند تجاوز استهلاك الحصة اليومية نسبة سبعين بالمئة أو عند حدوث أخطاء متكررة." },
  { company_id: 2, id: 99, collection_id: 9, language: "en", source_title: "FOREIGN TENANT", content: "FOREIGN CONFIDENTIAL user authentication backups secrets API rate limits deploy strategy." },
];

// 50+ relevant dev queries (EN exact, paraphrase, AR exact, AR morph/prefix/suffix/diacritics, mixed)
const DEV_POSITIVE = [
  ["Auth Policy", "BCrypt password hashing JWT"],
  ["Auth Policy", "HS256 JWT tokens refresh rotation"],
  ["Auth Policy", "short-lived authentication tokens"],
  ["Auth Policy", "user authentication BCrypt cost eleven"],
  ["Auth Policy", "password hashing refresh rotation"],
  ["Backup Runbook", "automated database backups seven days"],
  ["Backup Runbook", "point-in-time recovery bookmarks"],
  ["Backup Runbook", "quarterly restore drills database"],
  ["Backup Runbook", "daily backup restore procedure"],
  ["Backup Runbook", "database recovery bookmarks seven"],
  ["API Rate Limits", "Durable Object rate limiters"],
  ["API Rate Limits", "HTTP 429 burst ceilings"],
  ["API Rate Limits", "per-tenant fair usage quotas"],
  ["API Rate Limits", "rate limiters enforce usage quotas"],
  ["API Rate Limits", "burst ceilings exceeded 429"],
  ["Deploy Strategy", "zero-downtime releases schema migrations"],
  ["Deploy Strategy", "expand-and-contract migrations rollback"],
  ["Deploy Strategy", "instant version rollback smoke checks"],
  ["Deploy Strategy", "failed smoke checks rollback"],
  ["Deploy Strategy", "releases expand contract migrations"],
  ["Secrets Handling", "provider API keys encrypted AES-GCM"],
  ["Secrets Handling", "AES-GCM v2 keyrings at rest"],
  ["Secrets Handling", "redacted application logs error responses"],
  ["Secrets Handling", "encrypted API keys redacted logs"],
  ["Secrets Handling", "keyrings encrypted error responses"],
  ["سياسة الحضور والانصراف", "تسجيل الحضور والانصراف يومياً"],
  ["سياسة الحضور والانصراف", "الحضور والانصراف للموظفين"],
  ["سياسة الحضور والانصراف", "اعتماد ساعات العمل المتأخرة"],
  ["سياسة الحضور والانصراف", "ساعات العمل المشرف المباشر"],
  ["سياسة الحضور والانصراف", "الإنصراف والحضور اليومي"],
  ["دليل إدارة المهام", "تقسيم المشاريع الكبيرة مهام فرعية"],
  ["دليل إدارة المهام", "تحديد الأولوية وتاريخ الاستحقاق"],
  ["دليل إدارة المهام", "المهام الفرعية والمسؤول التنفيذ"],
  ["دليل إدارة المهام", "اداره المهام والمشاريع"],
  ["دليل إدارة المهام", "تاريخ الاستحقاق والأولوية"],
  ["سياسة حماية البيانات", "حماية بيانات الشركات مفاتيح الربط"],
  ["سياسة حماية البيانات", "مشاركة بيانات خارج المستأجر"],
  ["سياسة حماية البيانات", "تسجيل كل محاولة وصول"],
  ["سياسة حماية البيانات", "مفاتيح الربط البرمجي المستأجر"],
  ["سياسة حماية البيانات", "حمايه البيانات للمستأجر المصرح"],
  ["إجراءات المراجعة الداخلية", "طلبات الصرف والموافقات المالية"],
  ["إجراءات المراجعة الداخلية", "مراجعة مزدوجة مدير الحسابات"],
  ["إجراءات المراجعة الداخلية", "اعتماد الدفع النهائي مالية"],
  ["إجراءات المراجعة الداخلية", "الموافقة المالية والصرف"],
  ["إجراءات المراجعة الداخلية", "مراجعه مزدوجه الصرف النهائي"],
  ["دليل الإشعارات والتنبيهات", "تجاوز استهلاك الحصة اليومية"],
  ["دليل الإشعارات والتنبيهات", "التنبيهات الفورية سبعين بالمئة"],
  ["دليل الإشعارات والتنبيهات", "أخطاء متكررة التنبيهات"],
  ["دليل الإشعارات والتنبيهات", "استهلاك الحصه اليوميه اشعارات"],
  ["دليل الإشعارات والتنبيهات", "اشعارات وتنبيهات الأخطاء المتكررة"],
  ["Auth Policy", "مصادقة المستخدم JWT tokens"],
  ["Backup Runbook", "نسخ احتياطي database backups"],
];

// 50+ out-of-domain queries (25 EN + 25 AR, zero overlap with TaskTune docs)
const DEV_OOD = [
  "chocolate chip cookie recipe butter sugar",
  "premier league football standings goals",
  "volcano eruption lava magma geology",
  "violin concerto classical symphony orchestra",
  "tropical rainforest biodiversity canopy",
  "espresso machine latte art steaming milk",
  "solar eclipse corona astronomy telescope",
  "antique furniture wood restoration varnish",
  "marathon training running shoes hydration",
  "origami paper crane folding diagram",
  "coral reef snorkeling scuba diving fish",
  "mountain climbing rope harness glacier",
  "gardening tomatoes soil fertilizer compost",
  "photography aperture shutter speed bokeh",
  "chess opening sicilian defense gambit",
  "medieval castle architecture moat drawbridge",
  "electric guitar amplifier distortion pedal",
  "freshwater aquarium tropical plants filter",
  "hiking backpack trail map compass",
  "french pastry croissant laminated dough",
  "whale migration ocean currents acoustics",
  "ceramic pottery wheel kiln glaze",
  "yoga flexibility breathing meditation mat",
  "watercolor landscape brush pigment paper",
  "vintage vinyl record turntable cartridge",
  "وصفة تحضير البيتزا الإيطالية في المنزل",
  "مواعيد مباريات كأس العالم لكرة السلة",
  "أفضل الوجهات السياحية في جزر المالديف",
  "زراعة النعناع والريحان في الشرفة",
  "تاريخ الحضارة الفرعونية وبناء الأهرامات",
  "تمارين تقوية عضلات الظهر والبطن يومياً",
  "طريقة صنع القهوة التركية بالهيل",
  "أسعار السيارات الكهربائية الحديثة في السوق",
  "روايات الخيال العلمي الأكثر مبيعاً عالمياً",
  "العناية بالشعر الجاف باستخدام الزيوت الطبيعية",
  "رحلات التخييم في الصحراء ومراقبة النجوم",
  "كيفية تعلم العزف على آلة العود",
  "أطباق المأكولات البحرية المشوية بالليمون",
  "تفسير ظاهرة الشفق القطبي في الشمال",
  "صيانة الدراجات الهوائية وتغيير الإطارات",
  "الفرق بين الشاي الأخضر والأسود في الفوائد",
  "تصميم حدائق منزلية صغيرة بأسلوب عصري",
  "فن الخط العربي الديواني والرقعة",
  "مسارات المشي الجبلي في فصل الخريف",
  "تربية القطط المنزلية وتطعيماتها الأساسية",
  "أفلام الرسوم المتحركة الكلاسيكية للأطفال",
  "تحضير عصير المانجو الطازج بدون سكر",
  "أهم المعالم الأثرية في مدينة روما",
  "نصائح التصوير الفوتوغرافي وقت الغروب",
  "طريقة إعداد سلطة سيزر بالدجاج المشوي",
];

function evalRanker(rankFn) {
  let r1 = 0, r3 = 0, rrSum = 0;
  for (const [expected, query] of DEV_POSITIVE) {
    const hits = rankFn({ query, chunks: DEV_DOCS, tenantCompanyId: 1, topK: 3 });
    assert.ok(hits.every((h) => h.sourceTitle !== "FOREIGN TENANT"), "Cross-tenant leak!");
    const titles = hits.map((h) => h.sourceTitle);
    const idx = titles.indexOf(expected);
    if (idx === 0) r1 += 1;
    if (idx >= 0 && idx < 3) r3 += 1;
    rrSum += idx >= 0 ? 1 / (idx + 1) : 0;
  }
  let fp = 0;
  for (const q of DEV_OOD) {
    const hits = rankFn({ query: q, chunks: DEV_DOCS, tenantCompanyId: 1, topK: 3 });
    if (hits.length > 0) fp += 1;
  }
  return {
    pos: DEV_POSITIVE.length,
    ood: DEV_OOD.length,
    recall_at_1: Number((r1 / DEV_POSITIVE.length).toFixed(3)),
    recall_at_3: Number((r3 / DEV_POSITIVE.length).toFixed(3)),
    mrr: Number((rrSum / DEV_POSITIVE.length).toFixed(3)),
    ood_fp: fp,
    ood_fpr: Number((fp / DEV_OOD.length).toFixed(3)),
  };
}

test("ES-8 Dev Dataset (52 positive + 50 OOD): compare frozen V2 baseline vs V3", () => {
  const v2 = evalRanker(rankV2);
  const v3 = evalRanker(rankV3);
  console.log("RAG_DEV_COMPARE_JSON=" + JSON.stringify({ v2, v3 }));
  assert.ok(DEV_POSITIVE.length >= 50);
  assert.ok(DEV_OOD.length >= 50);
});
