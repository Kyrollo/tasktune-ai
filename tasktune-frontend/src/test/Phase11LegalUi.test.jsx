import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '../contexts/ThemeContext';
import LegalDocument from '../pages/legal/LegalDocument';
import Landing from '../pages/Landing';

function renderWithProviders(ui) {
  return render(
    <ThemeProvider>
      <MemoryRouter>{ui}</MemoryRouter>
    </ThemeProvider>,
  );
}

describe('Phase 11 Legal Pages & Footer Links (EN/AR RTL)', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.dir = 'ltr';
    document.documentElement.lang = 'en';
  });

  it('renders Terms of Service with draft lawyer-review banner, seller identity, BYOK & frozen workspace clauses', () => {
    renderWithProviders(<LegalDocument type="terms" />);
    expect(screen.getByRole('heading', { name: /Terms of Service/i })).toBeInTheDocument();
    expect(screen.getByTestId('legal-draft-banner')).toHaveTextContent(/pending independent lawyer review/i);
    expect(screen.getByText(/Kerollos Mansour/i)).toBeInTheDocument();
    expect(screen.getAllByText(/BYOK|Bring Your Own Key/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/90-day pre-deletion/i)).toBeInTheDocument();
    expect(screen.getByText(/does not hard-code Egyptian tax/i)).toBeInTheDocument();
  });

  it('renders Privacy Policy with EU hosting, Egypt PDPL review status & export/erasure disclosures', () => {
    renderWithProviders(<LegalDocument type="privacy" />);
    expect(screen.getByRole('heading', { name: /Privacy Policy/i })).toBeInTheDocument();
    expect(screen.getByTestId('legal-draft-banner')).toHaveTextContent(/Egypt PDPL/i);
    expect(screen.getByText(/tasktune-d1-eu-\*/i)).toBeInTheDocument();
    expect(screen.getByText(/schema v2\.0/i)).toBeInTheDocument();
    expect(screen.getByText(/self-erasure/i)).toBeInTheDocument();
  });

  it('renders Refund Policy with Paddle Merchant of Record (no Stripe), 7-day grace & 90-day retention', () => {
    renderWithProviders(<LegalDocument type="refund" />);
    expect(screen.getByRole('heading', { name: /Refund Policy/i })).toBeInTheDocument();
    expect(screen.getByTestId('legal-draft-banner')).toBeInTheDocument();
    expect(screen.getByText(/Paddle as Merchant of Record/i)).toBeInTheDocument();
    expect(screen.getByText(/Stripe is NOT used/i)).toBeInTheDocument();
    expect(screen.getByText(/7-day past_due grace/i)).toBeInTheDocument();
  });

  it('switches to Arabic RTL and renders localized headings and draft notice', () => {
    const { rerender } = renderWithProviders(<LegalDocument type="terms" />);
    fireEvent.click(screen.getByRole('button', { name: /التبديل إلى العربية/i }));
    expect(document.documentElement.dir).toBe('rtl');
    expect(screen.getByRole('heading', { name: 'شروط الاستخدام' })).toBeInTheDocument();
    expect(screen.getByTestId('legal-draft-banner')).toHaveTextContent(/مسودة قانونية أولية/);

    rerender(
      <ThemeProvider>
        <MemoryRouter><LegalDocument type="privacy" /></MemoryRouter>
      </ThemeProvider>,
    );
    expect(screen.getByRole('heading', { name: 'سياسة الخصوصية' })).toBeInTheDocument();

    rerender(
      <ThemeProvider>
        <MemoryRouter><LegalDocument type="refund" /></MemoryRouter>
      </ThemeProvider>,
    );
    expect(screen.getByRole('heading', { name: 'سياسة الاسترداد' })).toBeInTheDocument();
  });

  it('renders /terms, /privacy, and /refund links in the Landing page footer', () => {
    renderWithProviders(<Landing />);
    const termsLink = screen.getByRole('link', { name: /Terms of Service/i });
    const privacyLink = screen.getByRole('link', { name: /Privacy Policy/i });
    const refundLink = screen.getByRole('link', { name: /Refund Policy/i });
    expect(termsLink).toHaveAttribute('href', '/terms');
    expect(privacyLink).toHaveAttribute('href', '/privacy');
    expect(refundLink).toHaveAttribute('href', '/refund');
  });
});
