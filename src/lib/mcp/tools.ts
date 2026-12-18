import type { SupabaseClient } from '@supabase/supabase-js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { buildPropertyPnL, pnlPeriodLabel } from '@/lib/property-pnl';
import { buildScheduleESummaries } from '@/lib/schedule-e';
import { electionsFromRows } from '@/lib/depreciation';
import { necThreshold, rollupVendors, type NecExemptReason } from '@/lib/nec-1099';
import { PROPERTY_LIMITS, type Plan } from '@/lib/feature-gates';
import { fetchAll, loadProperties, periodRange } from '@/lib/mcp/data';
import type { DepreciationAsset, Expense, MileageTrip, Property } from '@/lib/types';

/**
 * Read-only tools for the HostFi MCP connector. Every query runs with the host's own token, so
 * row-level security keeps each tool to that host's rows. Nothing here writes, and nothing reads
 * credentials, bank links, W-9 files or receipt files.
 */

const year = z.number().int().min(2000).max(2100);
const month = z.number().int().min(1).max(12);
const propertyId = z.string().uuid();

function ok(data: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(data) }] };
}

function fail(message: string) {
  return { isError: true, content: [{ type: 'text' as const, text: message }] };
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

const TRUNCATED_NOTE = 'Only the first 20,000 rows were read, so totals may be incomplete. Narrow the period or property.';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function registerHostfiTools(server: McpServer, supabase: SupabaseClient, userId: string) {
  server.registerTool(
    'list_properties',
    {
      title: 'List properties',
      description: "The host's properties: id, name, location, type and whether each is active. Use the ids with the other tools.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const { rows } = await fetchAll<Record<string, unknown>>((from, to) =>
          supabase
            .from('properties')
            .select('id, name, city, state, property_type, status, bedrooms, bathrooms')
            .order('created_at', { ascending: true })
            .range(from, to)
        );
        return ok({ properties: rows.map(p => ({ ...p, status: p.status ?? 'active' })) });
      } catch (error) {
        console.error('[mcp] list_properties failed:', error);
        return fail('Could not read properties.');
      }
    }
  );

  server.registerTool(
    'get_pnl',
    {
      title: 'Profit and loss',
      description:
        'Profit and loss per property for a year, a month, or all time: bookings, gross, platform fees, net payout, cash expenses and profit. ' +
        'Mortgage interest and other tax-only categories are left out, as in the HostFi dashboard.',
      inputSchema: {
        year: year.optional().describe('Calendar year. Omit for all time.'),
        month: month.optional().describe('Month 1-12. Needs a year.'),
        property_id: propertyId.optional().describe('Limit to one property.'),
      },
      annotations: READ_ONLY,
    },
    async (args) => {
      if (args.month != null && args.year == null) return fail('A month needs a year.');
      try {
        const properties = (await loadProperties(supabase)).filter(p => !args.property_id || p.id === args.property_id);
        const revenue = await fetchAll<{ property_id: string; amount: number; payout_amount: number | null; date: string | null; check_in: string | null }>((from, to) => {
          let q = supabase.from('revenue').select('property_id, amount, payout_amount, date, check_in').order('id').range(from, to);
          if (args.property_id) q = q.eq('property_id', args.property_id);
          return q;
        });
        const expenses = await fetchAll<{ property_id: string; amount: number; date: string; category: string }>((from, to) => {
          let q = supabase.from('expenses').select('property_id, amount, date, category').order('id').range(from, to);
          if (args.property_id) q = q.eq('property_id', args.property_id);
          return q;
        });
        const y = args.year ?? 'all';
        const m = args.month ?? 'all';
        const rows = buildPropertyPnL(
          properties,
          revenue.rows.map(r => ({ ...r, amount: Number(r.amount), payout_amount: r.payout_amount == null ? undefined : Number(r.payout_amount), date: r.date ?? undefined, check_in: r.check_in ?? undefined })),
          expenses.rows.map(e => ({ ...e, amount: Number(e.amount) })),
          y,
          m
        );
        const totals = rows.reduce(
          (t, r) => ({ bookings: t.bookings + r.bookings, gross: t.gross + r.gross, fees: t.fees + r.fees, net: t.net + r.net, expenses: t.expenses + r.expenses, profit: t.profit + r.profit }),
          { bookings: 0, gross: 0, fees: 0, net: 0, expenses: 0, profit: 0 }
        );
        return ok({
          period: pnlPeriodLabel(y, m),
          properties: rows.map(r => ({ property_id: r.property.id, name: r.property.name, bookings: r.bookings, gross: r.gross, platform_fees: r.fees, net_payout: r.net, expenses: r.expenses, profit: r.profit })),
          totals: Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, round2(v)])),
          ...(revenue.truncated || expenses.truncated ? { note: TRUNCATED_NOTE } : {}),
        });
      } catch (error) {
        console.error('[mcp] get_pnl failed:', error);
        return fail('Could not compute profit and loss.');
      }
    }
  );

  server.registerTool(
    'list_expenses',
    {
      title: 'List expenses',
      description: "The host's expenses, newest first, with optional filters. Returns date, amount, category, vendor, description and property.",
      inputSchema: {
        year: year.optional(),
        month: month.optional().describe('Needs a year.'),
        property_id: propertyId.optional(),
        category: z.string().max(60).optional().describe('Exact category key, such as "repairs" or "utilities".'),
        vendor: z.string().max(100).optional().describe('Part of the vendor name.'),
        limit: z.number().int().min(1).max(200).default(50),
      },
      annotations: READ_ONLY,
    },
    async (args) => {
      if (args.month != null && args.year == null) return fail('A month needs a year.');
      try {
        const range = periodRange(args.year, args.month);
        let q = supabase
          .from('expenses')
          .select('id, date, amount, category, vendor, description, status, property_id', { count: 'exact' })
          .order('date', { ascending: false })
          .limit(args.limit);
        if (range) q = q.gte('date', range.from).lte('date', range.to);
        if (args.property_id) q = q.eq('property_id', args.property_id);
        if (args.category) q = q.eq('category', args.category);
        if (args.vendor) q = q.ilike('vendor', `%${args.vendor.replace(/[%_\\]/g, ' ')}%`);
        const { data, count, error } = await q;
        if (error) throw new Error(error.message);
        const names = new Map((await loadProperties(supabase)).map(p => [p.id, p.name]));
        return ok({
          total_matching: count ?? data?.length ?? 0,
          returned: data?.length ?? 0,
          expenses: (data ?? []).map(e => ({ ...e, amount: Number(e.amount), property: names.get(e.property_id) ?? null })),
        });
      } catch (error) {
        console.error('[mcp] list_expenses failed:', error);
        return fail('Could not read expenses.');
      }
    }
  );

  server.registerTool(
    'list_revenue',
    {
      title: 'List bookings and income',
      description: "The host's bookings and other income, newest check-in first: guest, dates, nights, platform, gross, fee and net payout.",
      inputSchema: {
        year: year.optional(),
        month: month.optional().describe('Needs a year.'),
        property_id: propertyId.optional(),
        limit: z.number().int().min(1).max(200).default(50),
      },
      annotations: READ_ONLY,
    },
    async (args) => {
      if (args.month != null && args.year == null) return fail('A month needs a year.');
      try {
        const range = periodRange(args.year, args.month);
        let q = supabase
          .from('revenue')
          .select('id, check_in, check_out, nights, platform, guest_name, amount, platform_fee, payout_amount, payout_date, confirmation_code, property_id', { count: 'exact' })
          .order('check_in', { ascending: false, nullsFirst: false })
          .limit(args.limit);
        if (range) q = q.gte('check_in', range.from).lte('check_in', range.to);
        if (args.property_id) q = q.eq('property_id', args.property_id);
        const { data, count, error } = await q;
        if (error) throw new Error(error.message);
        const names = new Map((await loadProperties(supabase)).map(p => [p.id, p.name]));
        return ok({
          total_matching: count ?? data?.length ?? 0,
          returned: data?.length ?? 0,
          bookings: (data ?? []).map(r => ({
            ...r,
            amount: Number(r.amount),
            platform_fee: r.platform_fee == null ? null : Number(r.platform_fee),
            payout_amount: r.payout_amount == null ? null : Number(r.payout_amount),
            property: names.get(r.property_id) ?? null,
          })),
        });
      } catch (error) {
        console.error('[mcp] list_revenue failed:', error);
        return fail('Could not read bookings.');
      }
    }
  );

  server.registerTool(
    'get_tax_summary',
    {
      title: 'Schedule E summary',
      description:
        'Schedule E figures per property for a tax year: rents received, each expense line, depreciation and standard mileage, with the total deductions. ' +
        'An estimate to review with a CPA, not tax advice.',
      inputSchema: { year },
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        const yearKey = String(args.year);
        const [properties, expenses, revenue, assets, trips, conventionRows] = await Promise.all([
          fetchAll<Property>((from, to) => supabase.from('properties').select('*').order('created_at').range(from, to)),
          fetchAll<Expense>((from, to) => supabase.from('expenses').select('*').gte('date', `${yearKey}-01-01`).lte('date', `${yearKey}-12-31`).order('id').range(from, to)),
          fetchAll<Record<string, unknown>>((from, to) => supabase.from('revenue').select('*').order('id').range(from, to)),
          fetchAll<DepreciationAsset>((from, to) => supabase.from('depreciation_assets').select('*').order('id').range(from, to)),
          fetchAll<MileageTrip>((from, to) => supabase.from('mileage_trips').select('*').order('id').range(from, to)),
          supabase.from('depreciation_conventions').select('tax_year, convention'),
        ]);
        const toNumber = (row: object, keys: string[]) => {
          const copy: Record<string, unknown> = { ...(row as Record<string, unknown>) };
          for (const k of keys) if (copy[k] != null) copy[k] = Number(copy[k]);
          return copy;
        };
        const schedule = buildScheduleESummaries({
          properties: properties.rows,
          expenses: expenses.rows.map(e => ({ ...e, amount: Number(e.amount) })),
          revenue: revenue.rows.map(r => toNumber(r, ['amount', 'payout_amount', 'platform_fee'])) as never,
          assets: assets.rows.map(a => toNumber(a, ['cost_basis', 'land_value', 'recovery_years'])) as unknown as DepreciationAsset[],
          trips: trips.rows.map(t => ({ ...t, miles: Number(t.miles) })),
          conventions: electionsFromRows(conventionRows.data),
          year: yearKey,
        });
        const summaries = [...schedule.propertySummaries, ...schedule.emptyProperties.filter(s => (schedule.revenueByProperty[s.property.id] ?? []).length > 0)];
        const truncated = [properties, expenses, revenue, assets, trips].some(r => r.truncated);
        return ok({
          tax_year: args.year,
          properties: summaries.map(s => ({
            property_id: s.property.id,
            name: s.property.name,
            property_type: s.property.property_type,
            lines: s.lineItems.filter(l => l.amount !== 0).map(l => ({ line: l.line, description: l.description, amount: round2(l.amount), ...(l.income ? { income: true } : {}) })),
            total_deductions: round2(s.totalDeductions),
            improvements_needing_an_asset: round2(s.needsAssetTotal),
          })),
          standard_mileage: { miles: schedule.mileage.totalMiles, deduction: schedule.mileage.totalDeduction, rate_per_mile: schedule.mileage.rate.rate },
          total_deductions: round2(schedule.totalDeductions),
          notes: schedule.insights.map(i => i.message),
          disclaimer: 'Estimate from HostFi data. Review with a CPA before filing.',
          ...(truncated ? { note: TRUNCATED_NOTE } : {}),
        });
      } catch (error) {
        console.error('[mcp] get_tax_summary failed:', error);
        return fail('Could not build the tax summary.');
      }
    }
  );

  server.registerTool(
    'get_1099_vendors',
    {
      title: '1099-NEC vendors',
      description:
        'Paid vendors for a tax year with totals, whether they are at or over the 1099-NEC threshold, and whether a W-9 is on file. ' +
        'Categories that are never reported (mortgage, rent, taxes, insurance, utilities) are shown separately.',
      inputSchema: { year },
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        const expenses = await fetchAll<{ id: string; vendor: string | null; amount: number; date: string; status: string; category: string; description: string | null; notes: string | null; paid_at: string | null }>((from, to) =>
          supabase
            .from('expenses')
            .select('id, vendor, amount, date, status, category, description, notes, paid_at')
            .gte('date', `${args.year}-01-01`)
            .lte('date', `${args.year}-12-31`)
            .order('id')
            .range(from, to)
        );
        const { data: profileRows, error } = await supabase.from('vendor_tax_profiles').select('vendor_key, w9_on_file, tin_last4, exempt_reason');
        if (error) throw new Error(error.message);
        const rollup = rollupVendors(
          expenses.rows.map(e => ({ id: e.id, vendor: e.vendor, amount: Number(e.amount), date: e.date, status: e.status, category: e.category, description: e.description, notes: e.notes, paidAt: e.paid_at })),
          (profileRows ?? []).map(p => ({ vendorKey: p.vendor_key as string, w9OnFile: Boolean(p.w9_on_file), tinLast4: (p.tin_last4 as string | null) ?? null, exemptReason: (p.exempt_reason as NecExemptReason | null) ?? null })),
          args.year
        );
        const threshold = necThreshold(args.year);
        return ok({
          tax_year: args.year,
          threshold,
          vendors: rollup.rows.map(r => ({
            vendor: r.vendorName,
            reportable_amount: r.amount,
            payments: r.expenseCount,
            status: r.status,
            at_or_over_threshold: r.atOrOverThreshold,
            w9_on_file: r.w9OnFile,
            not_reported_amount: r.excludedAmount,
          })),
          paid_without_a_vendor: { amount: rollup.unassignedAmount, payments: rollup.unassignedCount },
          ...(expenses.truncated ? { note: TRUNCATED_NOTE } : {}),
        });
      } catch (error) {
        console.error('[mcp] get_1099_vendors failed:', error);
        return fail('Could not read vendor payments.');
      }
    }
  );

  server.registerTool(
    'get_account_summary',
    {
      title: 'Account summary',
      description: "The host's HostFi plan and how many properties they have against what the plan includes.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const [{ data: profile }, { data: props, error }] = await Promise.all([
          supabase.from('profiles').select('plan').eq('id', userId).maybeSingle(),
          supabase.from('properties').select('status'),
        ]);
        if (error) throw new Error(error.message);
        const plan = ((profile?.plan as Plan | undefined) ?? 'free') as Plan;
        const active = (props ?? []).filter(p => p.status !== 'inactive').length;
        return ok({
          plan,
          properties: { total: props?.length ?? 0, active, inactive: (props?.length ?? 0) - active, included_in_plan: PROPERTY_LIMITS[plan] },
        });
      } catch (error) {
        console.error('[mcp] get_account_summary failed:', error);
        return fail('Could not read the account.');
      }
    }
  );
}
