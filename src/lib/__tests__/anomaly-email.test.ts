import { describe, it, expect } from 'vitest';
import { anomalyAlertEmail } from '../email-templates/alerts';

describe('anomalyAlertEmail', () => {
  it('shows a vendor name as text, never as HTML', () => {
    const { html } = anomalyAlertEmail({
      amount: 500, vendor: '<a href="https://example.com">Pay here</a>', property: 'Lake & Pine', category: 'utility', averageAmount: 100, date: '2026-12-20',
    });
    expect(html).not.toContain('<a href="https://example.com">');
    expect(html).toContain('&lt;a href=');
    expect(html).toContain('Lake &amp; Pine');
  });
});
