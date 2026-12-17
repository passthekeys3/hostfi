-- Lets a host mark a vendor as needing no 1099-NEC, with the reason (corporation, paid by card, government, rent or mortgage, other).
-- Null means the vendor is treated as reportable. Safe to run more than once.

alter table public.vendor_tax_profiles
  add column if not exists exempt_reason text;

alter table public.vendor_tax_profiles
  drop constraint if exists vendor_tax_profiles_exempt_reason_check;

alter table public.vendor_tax_profiles
  add constraint vendor_tax_profiles_exempt_reason_check
  check (exempt_reason is null or exempt_reason in ('corporation', 'paid_by_card', 'government', 'rent_or_mortgage', 'other'));
