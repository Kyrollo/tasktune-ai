// Phase 2 — Pure Bilingual (EN / AR RTL) Transactional Email Templates & Safe Header/URL Helpers
// Zero SQL, zero side effects. Strict HTML escaping & CRLF header-injection stripping.

const ROLE_LABELS = {
  en: { 0: "Employee", 1: "Supervisor", 2: "Manager", 3: "HR", 4: "CEO", 5: "Admin" },
  ar: { 0: "موظف", 1: "مشرف", 2: "مدير", 3: "موارد بشرية", 4: "رئيس تنفيذي", 5: "مسؤول" },
};

export function normalizeLocale(input) {
  const raw = String(input || "").trim().toLowerCase();
  return raw.startsWith("ar") ? "ar" : "en";
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function sanitizeHeaderValue(str, maxLen = 160) {
  return String(str ?? "")
    .replace(/[\r\n\x00-\x1f\x7f<>"]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

export function buildFromHeader({ companyName = "", senderName = "TaskTune AI", senderEmail = "" }) {
  const cleanEmail = sanitizeHeaderValue(senderEmail, 254).replace(/\s+/g, "");
  const cleanSender = sanitizeHeaderValue(senderName || "TaskTune AI", 80) || "TaskTune AI";
  const cleanCompany = sanitizeHeaderValue(companyName || "", 80);
  const display = cleanCompany ? `${cleanCompany} via ${cleanSender}` : cleanSender;
  return `${display} <${cleanEmail}>`;
}

export function buildSafeActionUrl(baseUrl, pathWithQuery) {
  try {
    const base = new URL(String(baseUrl || ""));
    const isLoopback = base.hostname === "127.0.0.1" || base.hostname === "localhost" || base.hostname === "[::1]";
    if (base.protocol !== "https:" && !(base.protocol === "http:" && isLoopback)) {
      return "";
    }
    const target = new URL(String(pathWithQuery || "/"), base.origin);
    if (target.origin !== base.origin) return "";
    return target.toString();
  } catch {
    return "";
  }
}

function wrapEmailLayout({ locale, title, intro, bodyHtml, ctaLabel = "", ctaUrl = "", footer = "" }) {
  const isAr = locale === "ar";
  const dir = isAr ? "rtl" : "ltr";
  const align = isAr ? "right" : "left";
  const safeTitle = escapeHtml(title);
  const safeIntro = escapeHtml(intro);
  const safeFooter = escapeHtml(footer);
  const ctaBlock =
    ctaLabel && ctaUrl
      ? `<p style="margin:24px 0"><a href="${escapeHtml(ctaUrl)}" style="display:inline-block;padding:12px 24px;background:#f97316;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600">${escapeHtml(ctaLabel)}</a></p>
         <p style="font-size:12px;color:#6b7280;word-break:break-all">${escapeHtml(ctaUrl)}</p>`
      : "";
  return `<!doctype html>
<html lang="${locale}" dir="${dir}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safeTitle}</title></head>
<body style="margin:0;padding:24px;background:#f5f7fa;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#111827;direction:${dir};text-align:${align}">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:28px">
    <div style="font-size:18px;font-weight:700;color:#f97316;margin-bottom:16px">TaskTune AI</div>
    <h1 style="font-size:20px;margin:0 0 12px;color:#111827">${safeTitle}</h1>
    <p style="font-size:14px;line-height:1.6;margin:0 0 16px;color:#374151">${safeIntro}</p>
    ${bodyHtml}
    ${ctaBlock}
    <hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0 12px">
    <p style="font-size:12px;line-height:1.5;color:#6b7280;margin:0">${safeFooter}</p>
  </div>
</body>
</html>`;
}

export function renderTransactionalEmail({ templateKey, locale = "en", vars = {} }) {
  const lang = normalizeLocale(locale);
  const isAr = lang === "ar";

  if (templateKey === "password_reset") {
    const actionUrl = buildSafeActionUrl(vars.baseUrl, `/reset-password?token=${encodeURIComponent(vars.token || "")}`);
    const subject = isAr ? "إعادة تعيين كلمة المرور — TaskTune AI" : "Reset your password — TaskTune AI";
    const title = isAr ? "إعادة تعيين كلمة المرور" : "Reset your password";
    const intro = isAr
      ? "تلقينا طلبًا لإعادة تعيين كلمة مرور حسابك. هذا الرابط صالح لمدة 60 دقيقة ويُستخدم مرة واحدة فقط."
      : "We received a request to reset your account password. This one-time link expires in 60 minutes.";
    const ctaLabel = isAr ? "إعادة تعيين كلمة المرور" : "Reset Password";
    const footer = isAr
      ? "إذا لم تطلب إعادة تعيين كلمة المرور، يمكنك تجاهل هذه الرسالة بأمان."
      : "If you did not request a password reset, you can safely ignore this email.";
    const bodyHtml = `<p style="font-size:13px;color:#4b5563;margin:0">${escapeHtml(isAr ? "لأسباب أمنية، سيتم تسجيل خروجك من جميع الجلسات الأخرى بعد تغيير كلمة المرور." : "For your security, all existing sessions will be revoked once your password is updated.")}</p>`;
    const htmlBody = wrapEmailLayout({ locale: lang, title, intro, bodyHtml, ctaLabel, ctaUrl: actionUrl, footer });
    const textBody = `${title}\n\n${intro}\n\n${actionUrl}\n\n${footer}`;
    return { subject: sanitizeHeaderValue(subject, 160), htmlBody, textBody };
  }

  if (templateKey === "email_verification") {
    const actionUrl = buildSafeActionUrl(vars.baseUrl, `/verify-email?token=${encodeURIComponent(vars.token || "")}`);
    const subject = isAr ? "تأكيد بريدك الإلكتروني — TaskTune AI" : "Verify your email address — TaskTune AI";
    const title = isAr ? "تأكيد البريد الإلكتروني" : "Verify your email address";
    const intro = isAr
      ? "يرجى تأكيد عنوان بريدك الإلكتروني لتفعيل حسابك في TaskTune AI. ينتهي الرابط خلال 24 ساعة."
      : "Please verify your email address to activate your TaskTune AI account. This link expires in 24 hours.";
    const ctaLabel = isAr ? "تأكيد البريد الإلكتروني" : "Verify Email";
    const footer = isAr
      ? "إذا لم تقم بإنشاء هذا الحساب، يمكنك تجاهل هذه الرسالة."
      : "If you did not create this account, you can safely ignore this email.";
    const htmlBody = "";
    const htmlBodyFinal = wrapEmailLayout({ locale: lang, title, intro, bodyHtml: htmlBody, ctaLabel, ctaUrl: actionUrl, footer });
    const textBody = `${title}\n\n${intro}\n\n${actionUrl}\n\n${footer}`;
    return { subject: sanitizeHeaderValue(subject, 160), htmlBody: htmlBodyFinal, textBody };
  }

  if (templateKey === "invitation") {
    const companyName = sanitizeHeaderValue(vars.companyName || (isAr ? "فريق العمل" : "your team"), 80);
    const roleCode = Number(vars.roleCode ?? 0);
    const roleLabel = ROLE_LABELS[lang][roleCode] || (typeof vars.roleName === "string" ? vars.roleName : ROLE_LABELS[lang][0]);
    const actionUrl = buildSafeActionUrl(vars.baseUrl, `/accept-invitation?token=${encodeURIComponent(vars.token || "")}`);
    const subject = isAr
      ? `دعوة للانضمام إلى ${companyName} على TaskTune AI`
      : `You're invited to join ${companyName} on TaskTune AI`;
    const title = isAr ? `انضم إلى ${companyName}` : `Join ${companyName}`;
    const intro = isAr
      ? `تمت دعوتك للانضمام إلى مساحة عمل ${companyName} بدور "${roleLabel}". الدعوة صالحة لمدة 48 ساعة وتُستخدم مرة واحدة فقط.`
      : `You have been invited to join the ${companyName} workspace as ${roleLabel}. This one-time invitation expires in 48 hours.`;
    const ctaLabel = isAr ? "قبول الدعوة" : "Accept Invitation";
    const footer = isAr
      ? "إذا لم تكن تتوقع هذه الدعوة، يرجى تجاهل هذه الرسالة."
      : "If you were not expecting this invitation, you can safely ignore this email.";
    const htmlBody = `<p style="font-size:13px;color:#4b5563;margin:0">${escapeHtml(isAr ? `المساحة: ${companyName} | الدور: ${roleLabel}` : `Workspace: ${companyName} | Role: ${roleLabel}`)}</p>`;
    const htmlBodyFinal = wrapEmailLayout({ locale: lang, title, intro, bodyHtml: htmlBody, ctaLabel, ctaUrl: actionUrl, footer });
    const textBody = `${title}\n\n${intro}\n\n${actionUrl}\n\n${footer}`;
    return { subject: sanitizeHeaderValue(subject, 160), htmlBody: htmlBodyFinal, textBody };
  }

  if (templateKey === "contact_inquiry") {
    const senderName = String(vars.name || "").trim() || (isAr ? "زائر" : "Website visitor");
    const senderEmail = String(vars.email || "").trim();
    const companyName = String(vars.companyName || "").trim();
    const subjText = String(vars.subject || "").trim() || (isAr ? "استفسار جديد" : "General inquiry");
    const message = String(vars.message || "").trim();
    const corr = String(vars.correlationId || "").trim();
    const subject = isAr
      ? `[استفسار تواصل] ${subjText}`
      : `[TaskTune Contact] ${subjText}`;
    const title = isAr ? "رسالة تواصل جديدة" : "New Contact Form Inquiry";
    const intro = isAr
      ? `تم استلام رسالة تواصل جديدة عبر نموذج التواصل العام.`
      : `A new inquiry was submitted via the public contact form.`;
    const bodyHtml = `
      <table style="width:100%;border-collapse:collapse;font-size:13px;margin:8px 0 16px">
        <tr><td style="padding:4px 8px;color:#6b7280;width:120px">${escapeHtml(isAr ? "الاسم" : "Name")}</td><td style="padding:4px 8px;color:#111827">${escapeHtml(senderName)}</td></tr>
        <tr><td style="padding:4px 8px;color:#6b7280">${escapeHtml(isAr ? "البريد الإلكتروني" : "Email")}</td><td style="padding:4px 8px;color:#111827">${escapeHtml(senderEmail)}</td></tr>
        ${companyName ? `<tr><td style="padding:4px 8px;color:#6b7280">${escapeHtml(isAr ? "الشركة" : "Company")}</td><td style="padding:4px 8px;color:#111827">${escapeHtml(companyName)}</td></tr>` : ""}
        <tr><td style="padding:4px 8px;color:#6b7280">${escapeHtml(isAr ? "الموضوع" : "Subject")}</td><td style="padding:4px 8px;color:#111827">${escapeHtml(subjText)}</td></tr>
        ${corr ? `<tr><td style="padding:4px 8px;color:#6b7280">${escapeHtml(isAr ? "المعرف" : "Correlation ID")}</td><td style="padding:4px 8px;color:#111827">${escapeHtml(corr)}</td></tr>` : ""}
      </table>
      <div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:12px;white-space:pre-wrap;font-size:14px;color:#111827">${escapeHtml(message)}</div>`;
    const footer = isAr ? "للرد على المرسل، استخدم الرد المباشر (Reply-To)." : "Use Reply-To to respond directly to the sender.";
    const htmlBody = wrapEmailLayout({ locale: lang, title, intro, bodyHtml, footer });
    const textBody = `${title}\nName: ${senderName}\nEmail: ${senderEmail}${companyName ? `\nCompany: ${companyName}` : ""}\nSubject: ${subjText}${corr ? `\nCorrelation ID: ${corr}` : ""}\n\n${message}`;
    return { subject: sanitizeHeaderValue(subject, 160), htmlBody, textBody };
  }

  if (templateKey === "operator_quota_alert") {
    const periodKey = String(vars.periodKey || "unknown");
    const sentCount = Number(vars.sentCount || 0);
    const limit = Number(vars.limit || 0);
    const pct = Number(vars.percentage || 0);
    const subject = isAr
      ? `[تنبيه المشغّل] استخدام البريد بلغ ${pct}% (${periodKey})`
      : `[Operator Alert] Email quota reached ${pct}% (${periodKey})`;
    const title = isAr ? "تنبيه استهلاك حصة البريد" : "Email Quota Threshold Alert";
    const intro = isAr
      ? `وصل إرسال البريد في الفترة ${periodKey} إلى ${sentCount} من أصل ${limit} رسالة (${pct}%). سيتم إعطاء الأولوية لرسائل إعادة تعيين كلمة المرور ووضع الرسائل الإضافية في قائمة الانتظار عند بلوغ الحد الأقصى.`
      : `Email volume for period ${periodKey} has reached ${sentCount} of ${limit} messages (${pct}%). Password reset emails are prioritized first; excess messages will be deferred cleanly once the cap is reached.`;
    const bodyHtml = `<p style="font-size:13px;color:#4b5563;margin:0">${escapeHtml(isAr ? "يمكنك مراجعة الحصص وإعدادات الإرسال عبر لوحة المشغّل (Platform Console)." : "Review quotas and outbox queue health inside the Platform Console.")}</p>`;
    const footer = isAr ? "رسالة تلقائية لمرة واحدة لكل فترة UTC." : "Automated one-time operator alert per UTC quota period.";
    const htmlBody = wrapEmailLayout({ locale: lang, title, intro, bodyHtml, footer });
    const textBody = `${title}\n\n${intro}\n\n${footer}`;
    return { subject: sanitizeHeaderValue(subject, 160), htmlBody, textBody };
  }

  throw new Error(`Unsupported email templateKey: ${templateKey}`);
}
