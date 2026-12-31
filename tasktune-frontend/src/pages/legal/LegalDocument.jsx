import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  Zap,
  Globe,
  Sun,
  Moon,
  Scale,
  Shield,
  ReceiptText,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
} from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';

const DOC_META = {
  terms: {
    icon: Scale,
    path: '/terms',
    title: {
      en: 'Terms of Service',
      ar: 'شروط الاستخدام',
    },
    subtitle: {
      en: 'Service terms, workspace lifecycle, BYOK AI billing responsibility, and HR/Payroll scope.',
      ar: 'شروط الخدمة، ودورة حياة مساحة العمل، ومسؤولية فواتير الذكاء الاصطناعي (BYOK)، ونطاق الموارد البشرية والرواتب.',
    },
    updated: {
      en: 'Draft Version — 2026-12-31 (Pending Legal Review)',
      ar: 'نسخة مسودة — 31 ديسمبر 2026 (بانتظار المراجعة القانونية)',
    },
  },
  privacy: {
    icon: Shield,
    path: '/privacy',
    title: {
      en: 'Privacy Policy',
      ar: 'سياسة الخصوصية',
    },
    subtitle: {
      en: 'EU data hosting, Egypt PDPL review status, tenant isolation, exports, and deletion rights.',
      ar: 'الاستضافة داخل الاتحاد الأوروبي، وحالة مراجعة قانون حماية البيانات المصري، وعزل الشركات، والتصدير والحذف.',
    },
    updated: {
      en: 'Draft Version — 2026-12-31 (Pending Legal Review)',
      ar: 'نسخة مسودة — 31 ديسمبر 2026 (بانتظار المراجعة القانونية)',
    },
  },
  refund: {
    icon: ReceiptText,
    path: '/refund',
    title: {
      en: 'Refund Policy',
      ar: 'سياسة الاسترداد',
    },
    subtitle: {
      en: 'Paddle Merchant of Record billing, cancellations, grace periods, and frozen export-only access.',
      ar: 'الفوترة عبر Paddle كتاجر معتمد، والإلغاء، وفترات السماح، والوصول المجمد المقتصر على التصدير.',
    },
    updated: {
      en: 'Draft Version — 2026-12-31 (Pending Legal Review)',
      ar: 'نسخة مسودة — 31 ديسمبر 2026 (بانتظار المراجعة القانونية)',
    },
  },
};

const DOC_SECTIONS = {
  terms: {
    en: [
      {
        heading: '1. Seller Identity & Service Scope',
        body: 'TaskTune AI is operated by Kerollos Mansour, an individual software developer based in Egypt (no registered company at this draft stage). The platform provides a shared multi-tenant SaaS workspace for projects, tasks, knowledge management, HR modules, and governed AI agents.',
      },
      {
        heading: '2. Workspace Roles, Isolation & Acceptable Use',
        body: 'Each customer organization operates inside a logically isolated workspace identified by a server-verified company_id. Access is governed strictly by server-enforced roles (Employee, Supervisor, Manager, HR, CEO, Company Admin, and Platform Admin operators with mandatory MFA). Customers may not attempt cross-tenant access, unauthorized scraping, abuse of shared limits, or uploading unlawful content.',
      },
      {
        heading: '3. Subscription Lifecycle & Frozen Workspaces',
        body: 'Plans are configurable data records managed by the platform operator (14-day Trial, Starter, Business, and Scale). Past-due subscriptions receive a 7-day grace period. Suspended subscriptions enter a frozen state: normal workspace operations, writes, AI executions, and background jobs are blocked server-side, while authorized authentication and tenant data export remain available. Workspaces are not deleted immediately and remain subject to a 90-day pre-deletion retention period with warnings.',
      },
      {
        heading: '4. Bring Your Own Key (BYOK) AI Responsibility',
        body: 'TaskTune AI subscription plans do not include AI provider credits or usage. Each company connects its own API key encrypted at rest and pays its selected AI provider directly according to that provider’s terms and pricing. AI outputs, editable drafts, and provider errors are surfaced transparently; human approval is required before AI agents send emails or mutate business records.',
      },
      {
        heading: '5. HR & Payroll Configuration Disclaimer',
        body: 'Payroll features provide configurable earnings, deductions, period approvals, payslips, and CSV exports only. TaskTune AI does not initiate bank transfers and does not hard-code Egyptian tax or social insurance rates. An independent accountant must supply and verify all statutory payroll rules before relying on calculated figures.',
      },
      {
        heading: '6. Capacity, Availability & Governing Law',
        body: 'Free-plan hosting carries shared platform quotas with no speed or uptime guarantee beyond measured capacity. Governing law, dispute resolution venue, liability limitations, and formal legal contact details remain placeholders pending independent legal counsel review.',
      },
    ],
    ar: [
      {
        heading: '1. هوية مقدم الخدمة ونطاقها',
        body: 'يُدار تطبيق تاسك تيون (TaskTune AI) بواسطة كيرلس منصور (Kerollos Mansour)، مطور برمجيات فرد مقيم في مصر (بدون شركة مسجلة في مرحلة المسودة الحالية). توفر المنصة مساحة عمل سحابية متعددة الشركات لإدارة المشاريع والمهام وقاعدة المعرفة ووحدات الموارد البشرية والوكلاء الذكيين الخاضعين للحوكمة.',
      },
      {
        heading: '2. الأدوار وعزل الشركات والاستخدام المقبول',
        body: 'تعمل كل شركة ضمن مساحة معزولة منطقيًا عبر معرّف company_id موثّق من الخادم. تُفرض الصلاحيات بالكامل على الخادم (موظف، مشرف، مدير، موارد بشرية، مدير تنفيذي، مسؤول شركة، ومشغل منصة بمصادقة ثنائية إلزامية). يُحظر أي محاولة للوصول عبر الشركات أو إساءة استخدام الحصص المشتركة أو رفع محتوى غير قانوني.',
      },
      {
        heading: '3. دورة حياة الاشتراك ومساحة العمل المجمدة',
        body: 'تُدار الباقات كبيانات قابلة للتعديل من مشغل المنصة (تجربة 14 يومًا، Starter، Business، Scale). تحصل الاشتراكات المتأخرة على فترة سماح 7 أيام. عند التعليق بسبب الاشتراك تدخل المساحة حالة التجميد: تُحظر عمليات الكتابة والمهام اليومية والذكاء الاصطناعي والمهام الخلفية من الخادم، بينما يظل تسجيل الدخول وتصدير بيانات الشركة المصرح به متاحين. لا يتم الحذف الفوري بل تخضع المساحة لفترة احتفاظ 90 يومًا مع إشعارات مسبقة.',
      },
      {
        heading: '4. مسؤولية فواتير الذكاء الاصطناعي (BYOK)',
        body: 'لا تشمل باقات تاسك تيون رصيدًا أو استخدامًا لمزودي الذكاء الاصطناعي. تُدخل كل شركة مفتاح API الخاص بها (مشفّر أثناء التخزين) وتدفع مباشرةً لمزود الذكاء الاصطناعي الذي تختاره. تُعرض أخطاء المزود والمسودات القابلة للتعديل بشفافية، ويشترط اعتماد بشري قبل إرسال رسائل بريد أو تعديل السجلات.',
      },
      {
        heading: '5. إخلاء مسؤولية إعدادات الموارد البشرية والرواتب',
        body: 'توفر وحدة الرواتب بنود بدلات واستقطاعات قابلة للتخصيص واعتمادًا للفترات وكشوف رواتب وتصدير CSV فقط. لا ينفذ تاسك تيون تحويلات بنكية ولا يتضمن نسب ضرائب أو تأمينات اجتماعية مصرية ثابتة. يجب أن يعتمد محاسب مختص جميع القواعد القانونية قبل الاعتماد على الحسابات.',
      },
      {
        heading: '6. السعة والتوافر والقانون الواجب التطبيق',
        body: 'تخضع الاستضافة المجانية لحصص منصة مشتركة ولا تتضمن ضمان سرعة أو توافر يتجاوز السعة المقاسة فعليًا. تبقى بنود القانون الواجب التطبيق، وتسوية النزاعات، وحدود المسؤولية، وبيانات التواصل القانونية الرسمية قيد المراجعة من محامٍ مستقل.',
      },
    ],
  },
  privacy: {
    en: [
      {
        heading: '1. Data Residency (EU Hosting) & Egypt PDPL Notice',
        body: 'Primary application databases use European Union jurisdiction hosting on Cloudflare D1 (tasktune-d1-eu-*). Compliance obligations under Egypt’s Personal Data Protection Law (PDPL), including any required licensing, controller registration, or cross-border transfer approvals for hosting data in the EU, are explicitly flagged pending independent lawyer review before commercial launch.',
      },
      {
        heading: '2. Categories of Data & Strict Tenant Isolation',
        body: 'We process identity and membership records, workspace tasks/projects/knowledge content, operational logs, email delivery metadata, and optional HR/payroll records. Every tenant query is scoped by company_id. Payroll and salary records are restricted server-side to HR, Company Admin, and the employee’s own payslips (redacted from CEO tenant exports). BYOK API keys are encrypted with AES-256-GCM and never written to plaintext logs.',
      },
      {
        heading: '3. Cookies & Local Storage',
        body: 'TaskTune AI uses strictly necessary HttpOnly refresh cookies, CSRF protections, and local UI preferences (theme, language, density). We do not use advertising trackers or third-party marketing cookies.',
      },
      {
        heading: '4. Your Rights: Export, Erasure & Retention',
        body: 'Authorized company administrators may download a full tenant data export (schema v2.0, excluding secrets and honoring role redactions) at any time, including while a subscription is suspended. Individual users may invoke GDPR-style self-erasure to pseudonymize personal email identifiers and deactivate access. Deleted workspaces follow a 90-day retention lifecycle before permanent removal.',
      },
      {
        heading: '5. Sub-Processors & External Services',
        body: 'Sub-processors include Cloudflare (Workers, D1 EU database, Access, Durable Objects), Resend (transactional email when enabled by the operator), Paddle (Merchant of Record billing when enabled), and any external AI provider explicitly configured by the customer via BYOK.',
      },
      {
        heading: '6. Privacy Contact (Placeholder)',
        body: 'Formal privacy contact address and Data Protection Officer/representative details: [legal-contact-pending-domain-setup]. Do not submit sensitive production data until legal review and domain verification are finalized.',
      },
    ],
    ar: [
      {
        heading: '1. موقع استضافة البيانات (الاتحاد الأوروبي) وملاحظة قانون حماية البيانات المصري',
        body: 'تُستضاف قواعد البيانات الأساسية في نطاق الاتحاد الأوروبي عبر Cloudflare D1 (tasktune-d1-eu-*). يخضع الامتثال لقانون حماية البيانات الشخصية المصري (PDPL)، بما في ذلك أي تراخيص أو موافقات مطلوبة لنقل أو استضافة البيانات داخل الاتحاد الأوروبي، لمراجعة محامٍ مستقل قبل الإطلاق التجاري.',
      },
      {
        heading: '2. فئات البيانات وعزل الشركات الصارم',
        body: 'نعالج بيانات الهوية والعضويات، والمشاريع والمهام وقاعدة المعرفة، وسجلات التشغيل، وبيانات إرسال البريد الوصفية، وسجلات الموارد البشرية والرواتب الاختيارية. تُقيد كل استعلامات الشركات بمعرّف company_id. تقتصر بيانات الرواتب على الموارد البشرية ومسؤول الشركة وكشف راتب الموظف نفسه (ومحجوبة في تصدير المدير التنفيذي). تُشفر مفاتيح BYOK عبر AES-256-GCM ولا تُسجل كنص صريح.',
      },
      {
        heading: '3. ملفات تعريف الارتباط والتخزين المحلي',
        body: 'يستخدم تاسك تيون ملفات تعريف ارتباط HttpOnly ضرورية فقط لتحديث الجلسات وحماية CSRF وتفضيلات الواجهة المحلية (المظهر واللغة والكثافة)، دون أي متتبعات إعلانية أو تسويقية.',
      },
      {
        heading: '4. حقوقك: التصدير والمحو والاحتفاظ',
        body: 'يمكن لمسؤول الشركة المصرح له تنزيل نسخة تصدير كاملة لبيانات الشركة (الإصدار v2.0 دون أسرار ومع احترام قيود الأدوار) في أي وقت، بما في ذلك أثناء تعليق الاشتراك. يمكن للمستخدم طلب محو بياناته الشخصية (استبدال البريد بمعرّف مستعار وتعطيل الوصول). تخضع المساحات المحذوفة لفترة احتفاظ 90 يومًا قبل الإزالة النهائية.',
      },
      {
        heading: '5. المعالجون الفرعيون والخدمات الخارجية',
        body: 'يشمل المعالجون الفرعيون Cloudflare (تشغيل Worker وقاعدة D1 EU وAccess وDurable Objects)، وResend (البريد عند التفعيل)، وPaddle (التاجر المعتمد للفوترة عند التفعيل)، وأي مزود ذكاء اصطناعي تختاره الشركة عبر BYOK.',
      },
      {
        heading: '6. جهة اتصال الخصوصية (مؤقت)',
        body: 'البريد الرسمي للخصوصية وبيانات مسؤول حماية البيانات قيد الإعداد: [legal-contact-pending-domain-setup]. يُرجى عدم إدخال بيانات إنتاج حساسة قبل اكتمال المراجعة القانونية والتحقق من النطاق.',
      },
    ],
  },
  refund: {
    en: [
      {
        heading: '1. Merchant of Record — Paddle Only (No Stripe)',
        body: 'When commercial billing is enabled, TaskTune AI uses Paddle as Merchant of Record to process checkout, taxes, invoices, renewals, and refunds. Stripe is NOT used for an Egypt-based seller. Individual-seller onboarding and final pricing remain subject to Paddle approval and owner confirmation.',
      },
      {
        heading: '2. Cancellation & Billing Cycles',
        body: 'Customers may cancel subscriptions at any time. Unless otherwise required by law or Paddle’s buyer terms, cancellation stops future renewals at the end of the current paid billing period. Changing plans respects seat limits and server-enforced downgrades.',
      },
      {
        heading: '3. Refund Requests & Review Window',
        body: 'Refund eligibility, statutory cooling-off periods, and pro-rata adjustments will follow Paddle’s Merchant of Record buyer policies once final commercial terms are reviewed by independent legal counsel and published before live checkout opens. No live charges occur while billing remains disabled.',
      },
      {
        heading: '4. Failed Renewals, Grace Period & Frozen Access',
        body: 'If a renewal payment fails, the workspace enters a 7-day past_due grace period with admin reminders. After grace expires, the workspace becomes suspended (frozen export-only): normal operations stop server-side while authorized login and full tenant data export remain available. Successful payment restores access automatically. Deletion occurs only after 90 days suspended with prior warnings.',
      },
      {
        heading: '5. AI Provider Charges Are Separate',
        body: 'Because TaskTune AI uses Bring Your Own Key (BYOK), any API fees billed by OpenAI, Anthropic, Google, Groq, or other providers are strictly between the customer and that provider and are not refundable through TaskTune AI or Paddle.',
      },
      {
        heading: '6. Billing Support Placeholder',
        body: 'Formal billing and refund contact details will be published after domain setup and legal review: [legal-contact-pending-domain-setup].',
      },
    ],
    ar: [
      {
        heading: '1. التاجر المعتمد — Paddle فقط (دون Stripe)',
        body: 'عند تفعيل الفوترة التجارية يستخدم تاسك تيون منصة Paddle كتاجر معتمد (Merchant of Record) لمعالجة الدفع والضرائب والفواتير والتجديد والاسترداد. لا يُستخدم Stripe لبائع مقيم في مصر. تبقى موافقة حساب البائع الفرد والأسعار النهائية قيد الاعتماد.',
      },
      {
        heading: '2. الإلغاء ودورات الفوترة',
        body: 'يمكن للعملاء إلغاء الاشتراك في أي وقت. يوقف الإلغاء التجديد المستقبلي بنهاية دورة الفوترة المدفوعة الحالية ما لم ينص القانون أو شروط Paddle على خلاف ذلك. يخضع تغيير الباقات لحدود المقاعد والضوابط المفروضة من الخادم.',
      },
      {
        heading: '3. طلبات الاسترداد ونافذة المراجعة',
        body: 'تخضع أهلية الاسترداد وفترات المراجعة القانونية لسياسات Paddle للمشترين بعد اعتماد الشروط التجارية النهائية من محامٍ مستقل وقبل فتح الدفع المباشر. لا تتم أي خصومات مالية حقيقية أثناء تعطيل الفوترة.',
      },
      {
        heading: '4. فشل التجديد وفترة السماح والتجميد',
        body: 'عند فشل التجديد تدخل المساحة فترة سماح 7 أيام مع تنبيهات للمسؤول. بعد انتهاء المهلة تدخل المساحة حالة التعليق المجمد (تصدير البيانات فقط): تتوقف العمليات الاعتيادية من الخادم مع بقاء تسجيل الدخول وتصدير البيانات متاحين. يعيد السداد الناجح التفعيل تلقائيًا، ولا يتم الحذف إلا بعد 90 يومًا من التعليق مع إشعارات مسبقة.',
      },
      {
        heading: '5. رسوم مزودي الذكاء الاصطناعي منفصلة',
        body: 'نظرًا لاعتماد نموذج BYOK، فإن أي رسوم استخدام لدى مزودي الذكاء الاصطناعي الخارجيين تُدفع مباشرة لهم ولا تُسترد عبر تاسك تيون أو Paddle.',
      },
      {
        heading: '6. التواصل الخاص بالفوترة (مؤقت)',
        body: 'سيتم نشر بيانات التواصل الرسمية للفوترة والاسترداد بعد إعداد النطاق والمراجعة القانونية: [legal-contact-pending-domain-setup].',
      },
    ],
  },
};

export default function LegalDocument({ type = 'terms' }) {
  const { language, setLanguage, isRtl, resolvedTheme, toggleTheme, t } = useTheme();
  const isAr = language === 'ar';

  useEffect(() => {
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'auto' });
  }, [type]);
  const langKey = isAr ? 'ar' : 'en';
  const meta = DOC_META[type] || DOC_META.terms;
  const sections = (DOC_SECTIONS[type] || DOC_SECTIONS.terms)[langKey];
  const Icon = meta.icon;
  const BackIcon = isRtl ? ArrowRight : ArrowLeft;

  const navItems = [
    { key: 'terms', to: '/terms', label: t('Terms of Service', isAr ? 'شروط الاستخدام' : 'Terms of Service') },
    { key: 'privacy', to: '/privacy', label: t('Privacy Policy', isAr ? 'سياسة الخصوصية' : 'Privacy Policy') },
    { key: 'refund', to: '/refund', label: t('Refund Policy', isAr ? 'سياسة الاسترداد' : 'Refund Policy') },
  ];

  return (
    <div className="min-h-screen bg-bg text-text-primary flex flex-col overflow-x-hidden">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:start-2 focus:z-[100] focus:bg-orange focus:text-white focus:px-4 focus:py-2 focus:rounded-lg focus:text-sm focus:font-semibold"
      >
        {t('Skip to main content', isAr ? 'تخطي إلى المحتوى الرئيسي' : 'Skip to main content')}
      </a>

      <header className="sticky top-0 z-40 border-b border-border bg-bg/90 backdrop-blur-md">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <Link to="/" className="flex items-center gap-2 shrink-0 min-w-0">
            <div className="w-8 h-8 bg-orange rounded-lg flex items-center justify-center shrink-0">
              <Zap size={16} className="text-white" aria-hidden="true" />
            </div>
            <span className="font-semibold text-sm sm:text-base text-text-primary truncate">TaskTune AI</span>
          </Link>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setLanguage(isAr ? 'en' : 'ar')}
              aria-label={isAr ? 'Switch to English' : 'التبديل إلى العربية'}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-border bg-surface hover:bg-surface-hover text-xs font-medium text-text-primary transition-colors"
            >
              <Globe size={14} aria-hidden="true" />
              <span>{isAr ? 'EN' : 'العربية'}</span>
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={resolvedTheme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
              className="p-2 rounded-lg border border-border bg-surface hover:bg-surface-hover text-text-secondary hover:text-text-primary transition-colors"
            >
              {resolvedTheme === 'light' ? <Moon size={14} aria-hidden="true" /> : <Sun size={14} aria-hidden="true" />}
            </button>
            <Link
              to="/login"
              className="px-3 py-1.5 rounded-lg bg-orange hover:bg-orange-hover text-white text-xs sm:text-sm font-medium transition-colors whitespace-nowrap"
            >
              {isAr ? 'تسجيل الدخول' : 'Sign In'}
            </Link>
          </div>
        </div>
      </header>

      <main id="main-content" className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-6 py-8 sm:py-12 min-w-0">
        <div className="mb-6">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs sm:text-sm text-text-secondary hover:text-orange transition-colors"
          >
            <BackIcon size={15} aria-hidden="true" />
            <span>{isAr ? 'العودة إلى الصفحة الرئيسية' : 'Back to home'}</span>
          </Link>
        </div>

        <nav aria-label={isAr ? 'الوثائق القانونية' : 'Legal documents'} className="flex flex-wrap gap-2 mb-6">
          {navItems.map((item) => {
            const active = item.key === type;
            return (
              <Link
                key={item.key}
                to={item.to}
                aria-current={active ? 'page' : undefined}
                className={`px-3 py-1.5 rounded-lg text-xs sm:text-sm font-medium border transition-colors ${
                  active
                    ? 'bg-orange/15 border-orange/40 text-orange'
                    : 'bg-surface border-border text-text-secondary hover:text-text-primary hover:bg-surface-hover'
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div
          role="note"
          data-testid="legal-draft-banner"
          className="mb-8 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 flex items-start gap-3"
        >
          <AlertTriangle size={18} className="text-amber-500 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="text-xs sm:text-sm text-text-primary leading-relaxed break-words min-w-0">
            {isAr
              ? 'مسودة قانونية أولية — بانتظار مراجعة محامٍ مستقل (بما يشمل ترخيص قانون حماية البيانات الشخصية المصري والإفصاح عن الاستضافة داخل الاتحاد الأوروبي) قبل الإطلاق التجاري.'
              : 'Draft legal notice — pending independent lawyer review (including Egypt PDPL licensing and EU data hosting disclosures) before commercial launch.'}
          </div>
        </div>

        <article className="bg-surface border border-border rounded-2xl p-6 sm:p-8 min-w-0">
          <div className="flex items-start gap-3 mb-6 pb-6 border-b border-border">
            <div className="w-10 h-10 rounded-xl bg-orange/15 border border-orange/30 flex items-center justify-center shrink-0">
              <Icon size={20} className="text-orange" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h1 className="text-2xl sm:text-3xl font-bold text-text-primary break-words">{meta.title[langKey]}</h1>
              <p className="text-sm text-text-secondary mt-1.5 break-words">{meta.subtitle[langKey]}</p>
              <p className="text-xs text-text-muted mt-2">{meta.updated[langKey]}</p>
            </div>
          </div>

          <div className="space-y-6">
            {sections.map((section) => (
              <section key={section.heading} className="space-y-2">
                <h2 className="text-base sm:text-lg font-semibold text-text-primary break-words">{section.heading}</h2>
                <p className="text-sm text-text-secondary leading-relaxed break-words">{section.body}</p>
              </section>
            ))}
          </div>
        </article>
      </main>

      <footer className="border-t border-border py-6 px-4 sm:px-6 mt-auto">
        <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <p className="text-xs text-text-muted">&copy; 2026 TaskTune AI</p>
          <nav aria-label={isAr ? 'روابط قانونية' : 'Legal links'} className="flex flex-wrap items-center gap-4 text-xs text-text-secondary">
            {navItems.map((item) => (
              <Link key={item.key} to={item.to} className="hover:text-orange transition-colors">
                {item.label}
              </Link>
            ))}
          </nav>
        </div>
      </footer>
    </div>
  );
}
