-- Database security rules and indexes cleanup (Supabase advisor findings).
--
-- Nothing here changes who can read or write which rows:
-- 1. RLS policies: `auth.uid()` becomes `(select auth.uid())`, so Postgres
--    works out the user ID once per query instead of once per row.
-- 2. alert_preferences: drop the catch-all policy that duplicated the four
--    per-action policies (same condition, so access is unchanged).
-- 3. Indexes for 12 foreign keys that had none.
-- 4. Drop 6 indexes that were exact duplicates of another index.
-- 5. Functions: pin search_path, and stop anon/signed-in users calling
--    the handle_new_user trigger function through the API.

-- 1. RLS: evaluate auth.uid() once per query ---------------------------------
alter policy delete_alert_preferences on public.alert_preferences using (((select auth.uid()) = user_id));
alter policy insert_alert_preferences on public.alert_preferences with check (((select auth.uid()) = user_id));
alter policy select_alert_preferences on public.alert_preferences using (((select auth.uid()) = user_id));
alter policy update_alert_preferences on public.alert_preferences using (((select auth.uid()) = user_id));
alter policy delete_anomaly_logs on public.anomaly_logs using (((select auth.uid()) = user_id));
alter policy insert_anomaly_logs on public.anomaly_logs with check (((select auth.uid()) = user_id));
alter policy select_anomaly_logs on public.anomaly_logs using (((select auth.uid()) = user_id));
alter policy update_anomaly_logs on public.anomaly_logs using (((select auth.uid()) = user_id));
alter policy "Users see own splits" on public.expense_splits using ((EXISTS ( SELECT 1
   FROM expenses
  WHERE ((expenses.id = expense_splits.expense_id) AND (expenses.user_id = (select auth.uid()))))));
alter policy delete_expenses on public.expenses using (((select auth.uid()) = user_id));
alter policy insert_expenses on public.expenses with check (((select auth.uid()) = user_id));
alter policy select_expenses on public.expenses using (((select auth.uid()) = user_id));
alter policy update_expenses on public.expenses using (((select auth.uid()) = user_id));
alter policy delete_inbound_emails on public.inbound_emails using (((select auth.uid()) = user_id));
alter policy insert_inbound_emails on public.inbound_emails with check (((select auth.uid()) = user_id));
alter policy select_inbound_emails on public.inbound_emails using (((select auth.uid()) = user_id));
alter policy update_inbound_emails on public.inbound_emails using (((select auth.uid()) = user_id));
alter policy "Users can manage own integrations" on public.integration_connections using (((select auth.uid()) = user_id));
alter policy delete_occupancy_tax_rates on public.occupancy_tax_rates using (((select auth.uid()) = user_id));
alter policy insert_occupancy_tax_rates on public.occupancy_tax_rates with check ((((select auth.uid()) = user_id) AND occupancy_tax_owns_property(property_id)));
alter policy select_occupancy_tax_rates on public.occupancy_tax_rates using (((select auth.uid()) = user_id));
alter policy update_occupancy_tax_rates on public.occupancy_tax_rates using (((select auth.uid()) = user_id)) with check ((((select auth.uid()) = user_id) AND occupancy_tax_owns_property(property_id)));
alter policy delete_occupancy_tax_remittances on public.occupancy_tax_remittances using (((select auth.uid()) = user_id));
alter policy insert_occupancy_tax_remittances on public.occupancy_tax_remittances with check ((((select auth.uid()) = user_id) AND occupancy_tax_owns_property(property_id)));
alter policy select_occupancy_tax_remittances on public.occupancy_tax_remittances using (((select auth.uid()) = user_id));
alter policy update_occupancy_tax_remittances on public.occupancy_tax_remittances using (((select auth.uid()) = user_id)) with check ((((select auth.uid()) = user_id) AND occupancy_tax_owns_property(property_id)));
alter policy delete_owner_statement_terms on public.owner_statement_terms using (((select auth.uid()) = user_id));
alter policy insert_owner_statement_terms on public.owner_statement_terms with check ((((select auth.uid()) = user_id) AND owner_statement_owns_property(property_id)));
alter policy select_owner_statement_terms on public.owner_statement_terms using (((select auth.uid()) = user_id));
alter policy update_owner_statement_terms on public.owner_statement_terms using (((select auth.uid()) = user_id)) with check ((((select auth.uid()) = user_id) AND owner_statement_owns_property(property_id)));
alter policy insert_parsed_emails on public.parsed_emails with check (((select auth.uid()) = user_id));
alter policy select_parsed_emails on public.parsed_emails using (((select auth.uid()) = user_id));
alter policy update_parsed_emails on public.parsed_emails using (((select auth.uid()) = user_id));
alter policy "Users see own mappings" on public.plaid_account_mappings using (((select auth.uid()) = user_id));
alter policy "Users see own ignored" on public.plaid_ignored_merchants using (((select auth.uid()) = user_id));
alter policy "Users see own items" on public.plaid_items using (((select auth.uid()) = user_id));
alter policy "Users see own rules" on public.plaid_recurring_rules using (((select auth.uid()) = user_id));
alter policy select_profiles on public.profiles using (((select auth.uid()) = id));
alter policy update_profiles on public.profiles using (((select auth.uid()) = id));
alter policy delete_properties on public.properties using (((select auth.uid()) = user_id));
alter policy insert_properties on public.properties with check (((select auth.uid()) = user_id));
alter policy select_properties on public.properties using (((select auth.uid()) = user_id));
alter policy update_properties on public.properties using (((select auth.uid()) = user_id));
alter policy delete_receipts on public.receipts using (((select auth.uid()) = user_id));
alter policy insert_receipts on public.receipts with check (((select auth.uid()) = user_id));
alter policy select_receipts on public.receipts using (((select auth.uid()) = user_id));
alter policy update_receipts on public.receipts using (((select auth.uid()) = user_id));
alter policy delete_recurring_expenses on public.recurring_expenses using (((select auth.uid()) = user_id));
alter policy insert_recurring_expenses on public.recurring_expenses with check (((select auth.uid()) = user_id));
alter policy select_recurring_expenses on public.recurring_expenses using (((select auth.uid()) = user_id));
alter policy update_recurring_expenses on public.recurring_expenses using (((select auth.uid()) = user_id));
alter policy delete_revenue on public.revenue using (((select auth.uid()) = user_id));
alter policy insert_revenue on public.revenue with check (((select auth.uid()) = user_id));
alter policy select_revenue on public.revenue using (((select auth.uid()) = user_id));
alter policy update_revenue on public.revenue using (((select auth.uid()) = user_id));
alter policy delete_tax_reconciliations on public.tax_reconciliations using (((select auth.uid()) = user_id));
alter policy insert_tax_reconciliations on public.tax_reconciliations with check (((select auth.uid()) = user_id));
alter policy select_tax_reconciliations on public.tax_reconciliations using (((select auth.uid()) = user_id));
alter policy update_tax_reconciliations on public.tax_reconciliations using (((select auth.uid()) = user_id)) with check (((select auth.uid()) = user_id));
alter policy delete_vendor_tax_profiles on public.vendor_tax_profiles using (((select auth.uid()) = user_id));
alter policy insert_vendor_tax_profiles on public.vendor_tax_profiles with check (((select auth.uid()) = user_id));
alter policy select_vendor_tax_profiles on public.vendor_tax_profiles using (((select auth.uid()) = user_id));
alter policy update_vendor_tax_profiles on public.vendor_tax_profiles using (((select auth.uid()) = user_id)) with check (((select auth.uid()) = user_id));
alter policy "Users can manage own webhooks" on public.webhook_subscriptions using (((select auth.uid()) = user_id));

-- 2. alert_preferences: remove the duplicate catch-all policy ------------------
-- select/insert/update/delete_alert_preferences already apply the same
-- (auth.uid() = user_id) rule to every action.
drop policy if exists "Users manage own alert prefs" on public.alert_preferences;

-- 3. Index foreign keys that had no covering index -----------------------------
create index if not exists idx_anomaly_logs_expense_id on public.anomaly_logs (expense_id);
create index if not exists idx_anomaly_logs_property_id on public.anomaly_logs (property_id);
create index if not exists idx_expenses_recurring_expense_id on public.expenses (recurring_expense_id);
create index if not exists idx_inbound_emails_expense_id on public.inbound_emails (expense_id);
create index if not exists idx_occupancy_tax_rates_property_id on public.occupancy_tax_rates (property_id);
create index if not exists idx_occupancy_tax_remittances_property_id on public.occupancy_tax_remittances (property_id);
create index if not exists idx_owner_statement_terms_property_id on public.owner_statement_terms (property_id);
create index if not exists idx_parsed_emails_expense_id on public.parsed_emails (expense_id);
create index if not exists idx_parsed_emails_property_id on public.parsed_emails (property_id);
create index if not exists idx_plaid_account_mappings_property_id on public.plaid_account_mappings (property_id);
create index if not exists idx_plaid_recurring_rules_property_id on public.plaid_recurring_rules (property_id);
create index if not exists idx_recurring_expenses_property_id on public.recurring_expenses (property_id);

-- 4. Drop exact duplicate indexes (the other index of each pair stays) ---------
drop index if exists public.idx_properties_guesty_id;        -- = idx_properties_guesty_listing_id
drop index if exists public.idx_properties_hostaway_id;      -- = idx_properties_hostaway_listing_id
drop index if exists public.idx_properties_ownerrez_id;      -- = idx_properties_ownerrez_property_id
drop index if exists public.idx_revenue_guesty_reservation;  -- = idx_revenue_guesty_reservation_id
drop index if exists public.idx_revenue_hostaway_booking;    -- = idx_revenue_hostaway_reservation_id
drop index if exists public.idx_revenue_ownerrez_booking;    -- = idx_revenue_ownerrez_booking_id

-- 5. Functions ----------------------------------------------------------------
-- Every name these functions use is already schema-qualified (public.*,
-- auth.uid()) or built in (now()), so an empty search_path is safe.
alter function public.handle_new_user() set search_path = '';
alter function public.update_updated_at() set search_path = '';
alter function public.update_updated_at_plaid() set search_path = '';
alter function public.occupancy_tax_owns_property(uuid) set search_path = '';
alter function public.owner_statement_owns_property(uuid) set search_path = '';

-- handle_new_user is a trigger on auth.users; nobody should call it via /rpc.
revoke execute on function public.handle_new_user() from public, anon, authenticated;
grant execute on function public.handle_new_user() to supabase_auth_admin, service_role;
