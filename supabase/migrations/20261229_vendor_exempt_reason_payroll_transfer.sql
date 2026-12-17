-- Adds two reasons a host can give for a vendor needing no 1099-NEC: payroll (W-2 wages) and a credit card
-- payment or bank transfer that is not a payment to a vendor. Safe to run more than once.

alter table public.vendor_tax_profiles
  drop constraint if exists vendor_tax_profiles_exempt_reason_check;

alter table public.vendor_tax_profiles
  add constraint vendor_tax_profiles_exempt_reason_check
  check (exempt_reason is null or exempt_reason in ('corporation', 'paid_by_card', 'government', 'rent_or_mortgage', 'payroll', 'card_payment_or_transfer', 'other'));
