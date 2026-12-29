import test from "node:test";
import assert from "node:assert/strict";
import { LocalVectorizeMockIndex, hybridRagSearch, computeRetrievalMetrics } from "../src/core/cf06_hybrid_rag.mjs";

// 50 grounded bilingual topic pairs (EN <-> AR) -> 100 cross-lingual queries (50 EN->AR + 50 AR->EN)
const BILINGUAL_TOPICS = [
  ["security_incident", "Incident Escalation Policy", "سياسة تصعيد الحوادث الأمنية"],
  ["data_retention", "Data Retention Schedule", "جدول الاحتفاظ بالبيانات وحذفها"],
  ["password_policy", "Password Complexity Standards", "معايير تعقيد كلمات المرور"],
  ["mfa_enrollment", "Multi-Factor Authentication Guide", "دليل تفعيل المصادقة الثنائية"],
  ["backup_restore", "Disaster Recovery Runbook", "دليل استعادة البيانات والطوارئ"],
  ["access_control", "Role-Based Access Control Matrix", "مصفوفة صلاحيات الوصول حسب الدور"],
  ["api_rate_limit", "API Rate Limiting Specification", "مواصفات تحديد معدل طلبات الواجهة"],
  ["tenant_isolation", "Multi-Tenant Isolation Architecture", "معمارية عزل بيانات المستأجرين"],
  ["audit_logging", "Audit Trail Compliance Rules", "قواعد سجل التدقيق والامتثال"],
  ["byok_encryption", "Customer Key Encryption Guide", "دليل تشفير مفاتيح العملاء"],
  ["project_kickoff", "Project Kickoff Checklist", "قائمة التحقق لبدء المشاريع"],
  ["sprint_planning", "Sprint Planning Guidelines", "إرشادات تخطيط سباقات العمل"],
  ["task_priority", "Task Prioritization Framework", "إطار تحديد أولويات المهام"],
  ["bug_triage", "Bug Triage and Severity Levels", "تصنيف الأخطاء ومستويات الخطورة"],
  ["code_review", "Code Review Quality Standards", "معايير جودة مراجعة الشيفرة"],
  ["release_checklist", "Production Release Checklist", "قائمة التحقق لإطلاق الإنتاج"],
  ["rollback_plan", "Deployment Rollback Procedure", "إجراءات التراجع عن النشر"],
  ["sla_targets", "Service Level Agreement Targets", "أهداف اتفاقية مستوى الخدمة"],
  ["oncall_rotation", "On-Call Rotation Handbook", "دليل مناوبات الدعم الفني"],
  ["postmortem_template", "Blameless Postmortem Template", "نموذج تحليل ما بعد الحادث"],
  ["onboarding_guide", "New Employee Onboarding Guide", "دليل تهيئة الموظفين الجدد"],
  ["remote_work", "Remote Work Security Policy", "سياسة أمن العمل عن بعد"],
  ["device_encryption", "Laptop Disk Encryption Policy", "سياسة تشفير أقراص الأجهزة"],
  ["phishing_report", "Phishing Incident Reporting", "الإبلاغ عن رسائل التصيد الاحتيالي"],
  ["vendor_review", "Third-Party Vendor Security Review", "مراجعة أمان الموردين الخارجيين"],
  ["privacy_gdpr", "Data Privacy and GDPR Rights", "خصوصية البيانات وحقوق حماية البيانات"],
  ["cookie_policy", "Browser Cookie Consent Policy", "سياسة موافقة ملفات تعريف الارتباط"],
  ["billing_cycles", "Subscription Billing and Invoices", "فوترة الاشتراكات والفواتير الشهرية"],
  ["quota_limits", "AI Token Quota Management", "إدارة حصص استهلاك الذكاء الاصطناعي"],
  ["webhook_signing", "Webhook HMAC Signature Verification", "التحقق من توقيع الويب هوك"],
  ["email_outbox", "Reliable Email Outbox Delivery", "تسليم البريد الإلكتروني الموثوق"],
  ["file_quarantine", "File Upload Malware Quarantine", "عزل وفحص الملفات المرفوعة"],
  ["rag_indexing", "Knowledge Base Chunk Indexing", "فهرسة مقاطع قاعدة المعرفة"],
  ["search_filters", "Global Search Filter Syntax", "صياغة فلاتر البحث الشامل"],
  ["org_chart", "Organization Chart Reporting Lines", "الهيكل التنظيمي وخطوط الإشراف"],
  ["dept_structure", "Department Hierarchy Management", "إدارة التسلسل الهرمي للأقسام"],
  ["position_titles", "Job Position Catalog Standards", "معايير دليل المسميات الوظيفية"],
  ["user_invitations", "User Account Invitation Workflow", "سير عمل دعوة المستخدمين الجدد"],
  ["session_revoke", "Active Session Revocation Guide", "دليل إلغاء الجلسات النشطة"],
  ["refresh_rotation", "Refresh Token Rotation Security", "أمان تدوير رموز التحديث"],
  ["perf_budgets", "Database Query Performance Budgets", "ميزانيات أداء استعلامات قاعدة البيانات"],
  ["cache_strategy", "Edge Caching Strategy Guide", "دليل استراتيجية التخزين المؤقت"],
  ["frontend_rtl", "Arabic RTL Layout Standards", "معايير تصميم الواجهة العربية"],
  ["a11y_wcag", "WCAG Accessibility Compliance", "الامتثال لمعايير إمكانية الوصول"],
  ["ci_pipeline", "Continuous Integration Pipeline", "خط أنابيب التكامل المستمر"],
  ["sbom_supply", "Software Supply Chain SBOM Policy", "سياسة قائمة مكونات البرمجيات"],
  ["secret_scanning", "Automated Secret Scanning Rules", "قواعد الفحص التلقائي للأسرار"],
  ["change_mgmt", "Change Management Approval Flow", "سير عمل الموافقة على التغييرات"],
  ["exec_reporting", "Executive KPI Reporting Guide", "دليل تقارير مؤشرات الأداء التنفيذية"],
  ["customer_export", "Tenant Data Export Procedure", "إجراءات تصدير بيانات المستأجر"],
];

// Deterministic local mock multilingual embedder mapping shared semantic topic space (for harness verification only; live multilingual model is externally gated)
function createMockMultilingualEmbedder(topics) {
  const dim = topics.length;
  return async (text) => {
    const lower = String(text || "").toLowerCase();
    const vec = new Array(dim).fill(0.01);
    for (let i = 0; i < topics.length; i += 1) {
      const [key, en, ar] = topics[i];
      const tokens = [...en.toLowerCase().split(/\s+/), ...ar.toLowerCase().split(/\s+/), key];
      let hits = 0;
      for (const tok of tokens) {
        if (tok.length >= 3 && lower.includes(tok)) hits += 1;
      }
      if (hits > 0) vec[i] += hits * 2.0;
    }
    return vec;
  };
}

test("CF-06 Hybrid RAG: 100-query EN<->AR benchmark (50 EN->AR + 50 AR->EN) & zero cross-tenant leakage", async () => {
  const vectorIndex = new LocalVectorizeMockIndex();
  const embedFn = createMockMultilingualEmbedder(BILINGUAL_TOPICS);
  const lexicalDocs = [];

  // Index 50 AR docs & 50 EN docs for Tenant 1 + 50 distractor docs for Tenant 2
  const upsertBatch = [];
  for (let i = 0; i < BILINGUAL_TOPICS.length; i += 1) {
    const [key, en, ar] = BILINGUAL_TOPICS[i];
    const arId = `t1-ar-${i}`;
    const enId = `t1-en-${i}`;
    const t2Id = `t2-secret-${i}`;
    lexicalDocs.push({ id: arId, companyId: 1, collectionId: 1, title: ar, content: `${ar} (${key})` });
    lexicalDocs.push({ id: enId, companyId: 1, collectionId: 2, title: en, content: `${en} (${key})` });
    lexicalDocs.push({ id: t2Id, companyId: 2, collectionId: 1, title: `${en} ${ar}`, content: `TENANT2 SECRET ${en} ${ar}` });

    upsertBatch.push(
      { id: arId, values: await embedFn(ar), metadata: { company_id: 1, collection_id: 1, title: ar, lang: "ar" } },
      { id: enId, values: await embedFn(en), metadata: { company_id: 1, collection_id: 2, title: en, lang: "en" } },
      { id: t2Id, values: await embedFn(`${en} ${ar}`), metadata: { company_id: 2, collection_id: 1, title: `T2 ${en}`, lang: "mixed" } },
    );
  }
  await vectorIndex.upsert(upsertBatch);

  // Run 50 EN -> AR queries (collection 1 holds AR docs) + 50 AR -> EN queries (collection 2 holds EN docs)
  const evaluations = [];
  const latencies = [];
  for (let i = 0; i < BILINGUAL_TOPICS.length; i += 1) {
    const [, en, ar] = BILINGUAL_TOPICS[i];
    const t0 = performance.now();
    const enToAr = await hybridRagSearch({ companyId: 1, query: en, collectionId: 1, topK: 5, lexicalDocs, vectorIndex, embedFn });
    latencies.push(performance.now() - t0);
    evaluations.push({ companyId: 1, direction: "EN->AR", expectedIds: [`t1-ar-${i}`], results: enToAr });

    const t1 = performance.now();
    const arToEn = await hybridRagSearch({ companyId: 1, query: ar, collectionId: 2, topK: 5, lexicalDocs, vectorIndex, embedFn });
    latencies.push(performance.now() - t1);
    evaluations.push({ companyId: 1, direction: "AR->EN", expectedIds: [`t1-en-${i}`], results: arToEn });
  }

  latencies.sort((a, b) => a - b);
  const p50Ms = Number(latencies[Math.floor(latencies.length / 2)].toFixed(3));
  const p95Ms = Number(latencies[Math.floor(latencies.length * 0.95)].toFixed(3));

  const metrics = computeRetrievalMetrics(evaluations, 5);
  console.log("CF06_RAG_MOCK_METRICS_JSON=" + JSON.stringify({
    mode: "LOCAL_MOCK_MULTILINGUAL_EMBEDDINGS (live multilingual model externally gated)",
    ...metrics,
    latencyP50Ms: p50Ms,
    latencyP95Ms: p95Ms,
  }));
  assert.equal(metrics.totalQueries, 100);
  assert.equal(metrics.crossTenantLeaks, 0, "Zero cross-tenant leakage allowed");
  assert.ok(metrics.recallAt5 >= 0.85, `Expected Recall@5 >= 0.85, got ${metrics.recallAt5}`);
  assert.ok(metrics.mrrAt10 >= 0.75, `Expected MRR@10 >= 0.75, got ${metrics.mrrAt10}`);
  assert.ok(metrics.ndcgAt10 >= 0.80, `Expected nDCG@10 >= 0.80, got ${metrics.ndcgAt10}`);

  // Mandatory company_id filter guard
  await assert.rejects(() => vectorIndex.query(new Array(50).fill(0.1), { topK: 5 }), /company_id/i);

  // Document deletion & reindex consistency: deleting t1-ar-0 removes it from vector results
  await vectorIndex.deleteByIds(["t1-ar-0"]);
  const afterDel = await hybridRagSearch({ companyId: 1, query: BILINGUAL_TOPICS[0][1], collectionId: 1, topK: 5, lexicalDocs: lexicalDocs.filter((d) => d.id !== "t1-ar-0"), vectorIndex, embedFn });
  assert.equal(afterDel.some((r) => r.id === "t1-ar-0"), false);

  // Empty retrieval on non-existent collection
  const emptyCol = await hybridRagSearch({ companyId: 1, query: "Incident Escalation", collectionId: 999, topK: 5, lexicalDocs, vectorIndex, embedFn });
  assert.equal(emptyCol.length, 0);
});
