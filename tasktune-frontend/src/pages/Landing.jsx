import { useEffect, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Zap, BarChart3, Brain, Users, Shield, CheckCircle, ArrowRight, Globe, BookOpen, Mail, Loader2 } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { emailService } from '../services/emailService';
import TurnstileWidget from '../components/TurnstileWidget';

const features = [
  { icon: CheckCircle, title: 'Projects & Task Workflows', desc: 'Organize projects, tasks, subtasks, dependencies, progress updates, and comments in isolated tenant workspaces.' },
  { icon: BookOpen, title: 'EN/AR Knowledge Base & RAG', desc: 'Manage bilingual collections and documents with tenant-scoped access controls and live permission re-checks.' },
  { icon: Brain, title: 'Governed AI Assistance', desc: 'Configure Bring Your Own Key (BYOK) providers with AES-256-GCM encryption, atomic quotas, and workspace kill switches.' },
  { icon: Shield, title: 'Security & Audit Trail', desc: 'Role-based access control, persistent sessions, MFA setup, hash-chained security events, and full tenant export.' },
  { icon: Users, title: 'Multi-Workspace Identity', desc: 'Global identities with tenant-scoped memberships, role boundaries, invitations, and seamless workspace switching.' },
  { icon: BarChart3, title: 'Executive Insights & Reports', desc: 'Real-time operational dashboards, communication approvals, and configurable usage & billing governance.' },
];

const roles = [
  { name: 'Employee', desc: 'Track assigned tasks, submit progress updates, search knowledge docs, and manage settings.' },
  { name: 'Supervisor', desc: 'Oversee team tasks, review blockers, track reports, and manage project execution.' },
  { name: 'Manager / CEO', desc: 'Access executive dashboards, operational reports, approvals, and workspace oversight.' },
  { name: 'Admin', desc: 'Manage members, invitations, RBAC matrix, BYOK AI configs, billing, security, and exports.' },
];

export default function Landing({ focusContact = false }) {
  const navigate = useNavigate();
  const { language, setLanguage, t } = useTheme();
  const isAr = language === 'ar';

  const [contact, setContact] = useState({ name: '', email: '', companyName: '', subject: '', message: '' });
  const [turnstileToken, setTurnstileToken] = useState('');
  const [contactSubmitting, setContactSubmitting] = useState(false);
  const [contactError, setContactError] = useState('');
  const [contactStatus, setContactStatus] = useState(null); // { deliveryStatus, message }

  useEffect(() => {
    if (focusContact || (typeof window !== 'undefined' && window.location.hash === '#contact')) {
      document.getElementById('contact')?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [focusContact]);

  const toggleLanguage = () => setLanguage(isAr ? 'en' : 'ar');

  const handleContactSubmit = async (e) => {
    e.preventDefault();
    setContactError('');
    setContactStatus(null);
    const trimmedEmail = contact.email.trim().toLowerCase();
    const trimmedMessage = contact.message.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@') || !trimmedMessage || trimmedMessage.length > 2000) {
      setContactError(t('contact.errValidation'));
      return;
    }
    setContactSubmitting(true);
    try {
      const { data } = await emailService.submitContactInquiry({
        name: contact.name.trim(),
        email: trimmedEmail,
        companyName: contact.companyName.trim(),
        subject: contact.subject.trim(),
        message: trimmedMessage,
        locale: language,
        ...(turnstileToken ? { turnstileToken } : {}),
      });
      const deliveryStatus = data?.deliveryStatus || 'DeliveryDisabled';
      const statusMsg =
        deliveryStatus === 'Sent'
          ? t('contact.statusSent')
          : deliveryStatus === 'Queued'
            ? t('contact.statusQueued')
            : t('contact.statusDisabled');
      setContactStatus({ deliveryStatus, message: statusMsg });
      setContact({ name: '', email: '', companyName: '', subject: '', message: '' });
    } catch (err) {
      const status = err?.response?.status;
      if (status === 429) {
        setContactError(t('contact.errRateLimit'));
      } else if (status === 400) {
        setContactError(err?.response?.data?.message || t('contact.errValidation'));
      } else {
        setContactError(err?.response?.data?.message || t('contact.errGeneric'));
      }
    } finally {
      setContactSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-bg text-text-primary">
      {/* Nav */}
      <nav className="fixed top-0 w-full bg-bg/90 backdrop-blur-md border-b border-border z-50">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <div className="w-8 h-8 sm:w-9 sm:h-9 bg-orange rounded-lg flex items-center justify-center shrink-0">
              <Zap size={18} className="text-white" />
            </div>
            <span className="text-sm sm:text-xl font-bold text-text-primary whitespace-nowrap">{t('TaskTune AI', 'TaskTune AI')}</span>
          </div>
          <div className="flex items-center gap-1 sm:gap-4 shrink-0">
            <button
              type="button"
              data-testid="landing-lang-toggle"
              onClick={toggleLanguage}
              aria-label={isAr ? 'Switch language to English' : 'التبديل إلى اللغة العربية'}
              className="inline-flex items-center gap-1 px-2 sm:px-3 py-1.5 rounded-lg border border-border text-xs font-medium text-text-secondary hover:text-text-primary hover:bg-surface-hover transition-colors whitespace-nowrap"
            >
              <Globe size={13} />
              <span>{isAr ? 'EN' : 'العربية'}</span>
            </button>
            <Link to="/login" className="px-1.5 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm text-text-secondary hover:text-text-primary transition-colors whitespace-nowrap">
              {isAr ? 'تسجيل الدخول' : 'Sign In'}
            </Link>
            <a href="#contact" className="hidden md:inline-block px-3 py-2 text-sm text-text-secondary hover:text-text-primary transition-colors whitespace-nowrap">
              {t('contact.nav')}
            </a>
            <Link to="/accept-invitation" className="hidden sm:inline-block px-3 py-2 text-sm text-text-secondary hover:text-text-primary transition-colors whitespace-nowrap">
              {isAr ? 'قبول دعوة' : 'Accept Invite'}
            </Link>
            <Link to="/onboarding" className="px-2.5 sm:px-5 py-1.5 sm:py-2 bg-orange hover:bg-orange-hover text-white text-xs sm:text-sm font-medium rounded-lg transition-colors inline-block whitespace-nowrap">
              {isAr ? 'إنشاء مساحة عمل' : 'Launch Workspace'}
            </Link>
          </div>
        </div>
      </nav>

      {/* Hero */}
      <main id="main-content">
        <section className="pt-32 pb-20 px-6">
          <div className="max-w-4xl mx-auto text-center">
            <div className="inline-flex items-center gap-2 px-4 py-1.5 bg-orange/10 text-orange text-sm rounded-full mb-6">
              <Zap size={14} />
              <span>{isAr ? 'إدارة عمل متعددة المستأجرين مدعومة بالذكاء الاصطناعي' : 'Multi-Tenant AI Work Management'}</span>
            </div>
            <h1 className="text-4xl sm:text-5xl md:text-6xl font-bold text-text-primary leading-tight mb-6">
              {isAr ? (
                <>أدر عمل فريقك بذكاء<br />مع <span className="text-orange">TaskTune AI</span></>
              ) : (
                <>Manage Work Smarter<br />with <span className="text-orange">AI Governance</span></>
              )}
            </h1>
            <p className="text-base sm:text-lg text-text-secondary max-w-2xl mx-auto mb-10">
              {isAr
                ? 'منصة متعددة المستأجرين تجمع إدارة المشاريع والمهام وقواعد المعرفة ثنائية اللغة وضوابط الذكاء الاصطناعي والأمان في مساحة عمل معزولة واحدة.'
                : 'TaskTune AI combines isolated multi-tenant project delivery, bilingual knowledge retrieval, role-based access control, and governed AI assistance in one secure workspace.'}
            </p>
            <div className="flex flex-wrap items-center gap-4 justify-center">
              <button
                type="button"
                onClick={() => navigate('/onboarding')}
                className="px-8 py-3 bg-orange hover:bg-orange-hover text-white font-medium rounded-lg transition-colors inline-flex items-center gap-2"
              >
                <span>{isAr ? 'إنشاء مساحة عمل' : 'Launch Workspace'}</span>
                <ArrowRight size={18} className="rtl:rotate-180" />
              </button>
              <button
                type="button"
                onClick={() => document.getElementById('features')?.scrollIntoView({ behavior: 'smooth' })}
                className="px-8 py-3 border border-border text-text-primary hover:bg-surface-hover rounded-lg transition-colors"
              >
                {isAr ? 'استكشف المزايا' : 'Explore Features'}
              </button>
            </div>
          </div>
        </section>

        {/* Stats */}
        <section className="py-12 border-y border-border">
          <div className="max-w-5xl mx-auto px-6 grid grid-cols-2 md:grid-cols-4 gap-8 text-center">
            {[
              { n: 'EN / AR', l: isAr ? 'دعم كامل RTL / LTR' : 'Full RTL / LTR Support' },
              { n: '3', l: isAr ? 'خطط قابلة للتهيئة' : 'Configurable Profiles' },
              { n: 'RBAC', l: isAr ? 'صلاحيات مبنية على الأدوار' : 'Tenant-Scoped Roles' },
              { n: 'AES-GCM', l: isAr ? 'تشفير مفاتيح BYOK' : 'Encrypted BYOK Keys' },
            ].map((s) => (
              <div key={s.l}>
                <p className="text-2xl sm:text-3xl font-bold text-orange">{s.n}</p>
                <p className="text-sm text-text-secondary mt-1">{s.l}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Features */}
        <section id="features" className="py-20 px-6">
          <div className="max-w-6xl mx-auto">
            <div className="text-center mb-14">
              <h2 className="text-3xl font-bold text-text-primary mb-4">
                {isAr ? 'كل ما تحتاجه لتنفيذ العمل بأمان' : 'Core SaaS Capabilities'}
              </h2>
              <p className="text-text-secondary max-w-lg mx-auto">
                {isAr
                  ? 'بنية معزولة لكل شركة مع تحكم كامل في الاستخدام والأمان.'
                  : 'Purpose-built tenant isolation, bilingual collaboration, and transparent plan enforcement.'}
              </p>
            </div>
            <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
              {features.map((f) => (
                <div key={f.title} className="bg-surface border border-border rounded-xl p-6 hover:border-orange/40 transition-colors">
                  <div className="w-12 h-12 bg-orange/10 rounded-lg flex items-center justify-center mb-4">
                    <f.icon size={24} className="text-orange" />
                  </div>
                  <h3 className="text-lg font-semibold text-text-primary mb-2">{t(f.title, f.title)}</h3>
                  <p className="text-sm text-text-secondary leading-relaxed">{f.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Roles */}
        <section className="py-20 px-6 bg-surface/50">
          <div className="max-w-5xl mx-auto">
            <div className="text-center mb-14">
              <h2 className="text-3xl font-bold text-text-primary mb-4">{isAr ? 'مصممة لكل دور في الفريق' : 'Built for Every Workspace Role'}</h2>
              <p className="text-text-secondary">{isAr ? 'لوحات متابعة وأدوات مخصصة مع فرض الصلاحيات على الخادم.' : 'Tailored dashboards and server-enforced authorization per tenant membership.'}</p>
            </div>
            <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-5">
              {roles.map((r) => (
                <div key={r.name} className="bg-surface border border-border rounded-xl p-5">
                  <div className="w-10 h-10 bg-orange/10 rounded-lg flex items-center justify-center mb-3">
                    <Users size={20} className="text-orange" />
                  </div>
                  <h3 className="text-base font-semibold text-text-primary mb-1">{t(r.name, r.name)}</h3>
                  <p className="text-sm text-text-secondary">{r.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* CTA */}
        <section className="py-20 px-6">
          <div className="max-w-3xl mx-auto text-center">
            <h2 className="text-3xl font-bold text-text-primary mb-4">{isAr ? 'ابدأ مساحة العمل المعزولة اليوم' : 'Ready to Provision Your Workspace?'}</h2>
            <p className="text-text-secondary mb-8">{isAr ? 'خطط تهيئة تجريبية فقط — لا توجد مدفوعات حية مفعّلة.' : 'Configurable test profiles active — live commercial billing is disabled.'}</p>
            <button
              type="button"
              onClick={() => navigate('/onboarding')}
              className="px-8 py-3 bg-orange hover:bg-orange-hover text-white font-medium rounded-lg transition-colors"
            >
              {isAr ? 'إعداد مساحة العمل' : 'Configure Workspace'}
            </button>
          </div>
        </section>

        {/* Public Contact Form */}
        <section id="contact" data-testid="public-contact-section" className="py-20 px-4 sm:px-6 bg-surface/40 border-t border-border">
          <div className="max-w-2xl mx-auto">
            <div className="text-center mb-10">
              <div className="w-12 h-12 bg-orange/10 rounded-xl flex items-center justify-center mx-auto mb-4">
                <Mail size={22} className="text-orange" aria-hidden="true" />
              </div>
              <h2 className="text-3xl font-bold text-text-primary mb-2">{t('contact.title')}</h2>
              <p className="text-sm sm:text-base text-text-secondary">{t('contact.subtitle')}</p>
            </div>

            <form
              data-testid="public-contact-form"
              onSubmit={handleContactSubmit}
              className="bg-surface border border-border rounded-2xl p-5 sm:p-8 space-y-4 shadow-sm"
            >
              {contactError && (
                <div role="alert" data-testid="contact-error" className="p-3 rounded-lg bg-danger/10 border border-danger/30 text-sm text-danger">
                  {contactError}
                </div>
              )}
              {contactStatus && (
                <div
                  role="status"
                  aria-live="polite"
                  data-testid="contact-status"
                  data-delivery-status={contactStatus.deliveryStatus}
                  className={`p-3 rounded-lg border text-sm ${
                    contactStatus.deliveryStatus === 'Sent'
                      ? 'bg-success/10 border-success/30 text-success'
                      : 'bg-info/10 border-info/30 text-info'
                  }`}
                >
                  {contactStatus.message}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="contact-name" className="block text-xs font-medium text-text-secondary mb-1.5">
                    {t('contact.name')}
                  </label>
                  <input
                    id="contact-name"
                    type="text"
                    maxLength={100}
                    value={contact.name}
                    onChange={(e) => setContact((p) => ({ ...p, name: e.target.value }))}
                    placeholder={t('contact.namePlaceholder')}
                    className="w-full bg-bg border border-border rounded-lg px-3.5 py-2.5 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-orange transition-colors"
                  />
                </div>
                <div>
                  <label htmlFor="contact-email" className="block text-xs font-medium text-text-secondary mb-1.5">
                    {t('contact.email')} *
                  </label>
                  <input
                    id="contact-email"
                    type="email"
                    required
                    maxLength={254}
                    value={contact.email}
                    onChange={(e) => setContact((p) => ({ ...p, email: e.target.value }))}
                    placeholder={t('contact.emailPlaceholder')}
                    className="w-full bg-bg border border-border rounded-lg px-3.5 py-2.5 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-orange transition-colors"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="contact-company" className="block text-xs font-medium text-text-secondary mb-1.5">
                    {t('contact.company')}
                  </label>
                  <input
                    id="contact-company"
                    type="text"
                    maxLength={120}
                    value={contact.companyName}
                    onChange={(e) => setContact((p) => ({ ...p, companyName: e.target.value }))}
                    placeholder={t('contact.companyPlaceholder')}
                    className="w-full bg-bg border border-border rounded-lg px-3.5 py-2.5 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-orange transition-colors"
                  />
                </div>
                <div>
                  <label htmlFor="contact-subject" className="block text-xs font-medium text-text-secondary mb-1.5">
                    {t('contact.subject')}
                  </label>
                  <input
                    id="contact-subject"
                    type="text"
                    maxLength={160}
                    value={contact.subject}
                    onChange={(e) => setContact((p) => ({ ...p, subject: e.target.value }))}
                    placeholder={t('contact.subjectPlaceholder')}
                    className="w-full bg-bg border border-border rounded-lg px-3.5 py-2.5 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-orange transition-colors"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="contact-message" className="block text-xs font-medium text-text-secondary mb-1.5">
                  {t('contact.message')} *
                </label>
                <textarea
                  id="contact-message"
                  required
                  rows={4}
                  maxLength={2000}
                  value={contact.message}
                  onChange={(e) => setContact((p) => ({ ...p, message: e.target.value }))}
                  placeholder={t('contact.messagePlaceholder')}
                  className="w-full bg-bg border border-border rounded-lg px-3.5 py-2.5 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-orange transition-colors resize-y"
                />
              </div>

              <TurnstileWidget action="public_form" isAr={isAr} onVerify={(tok) => setTurnstileToken(tok)} />

              <button
                type="submit"
                data-testid="contact-submit-btn"
                disabled={contactSubmitting}
                className="w-full inline-flex items-center justify-center gap-2 px-6 py-2.5 bg-orange hover:bg-orange-hover text-white font-medium text-sm rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {contactSubmitting && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                <span>{contactSubmitting ? t('contact.submitting') : t('contact.submit')}</span>
              </button>
            </form>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-border py-8 px-6">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 bg-orange rounded-md flex items-center justify-center">
              <Zap size={14} className="text-white" />
            </div>
            <span className="text-sm font-semibold text-text-primary">TaskTune AI</span>
          </div>
          <nav aria-label={t('Legal', 'Legal')} className="flex flex-wrap items-center gap-4 text-xs text-text-secondary">
            <Link to="/terms" className="hover:text-orange transition-colors">{t('Terms of Service')}</Link>
            <Link to="/privacy" className="hover:text-orange transition-colors">{t('Privacy Policy')}</Link>
            <Link to="/refund" className="hover:text-orange transition-colors">{t('Refund Policy')}</Link>
          </nav>
          <p className="text-xs text-text-muted">&copy; 2026 TaskTune AI. All rights reserved.</p>
        </div>
      </footer>
    </div>
  );
}
