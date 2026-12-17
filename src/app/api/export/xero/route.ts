import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { createClient } from '@supabase/supabase-js';
import type { Expense } from '@/lib/types';

type XeroExpenseCategory = Expense['category'];
import { canAccessFeature, type Plan } from '@/lib/feature-gates';
import {
  generateXeroBillsCSV,
  generateXeroBankStatementCSV,
  generateXeroJournalCSV,
  type XeroDepreciationEntry,
  type XeroExpense,
} from '@/lib/xero-export';
import { isCashExpense } from '@/lib/expense-categories';
import { expenseScheduleELine, improvementTreatment, DE_MINIMIS_LABEL, type PropertyType } from '@/lib/tax-mapping';
import { electionsFromRows, scheduleForAsset, type ScheduleAsset } from '@/lib/depreciation';

function getServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key);
}

/**
 * GET /api/export/xero?format=bills|bank|journal&from=YYYY-MM-DD&to=YYYY-MM-DD&property_id=xxx
 * 
 * Exports expenses in Xero-compatible CSV format.
 * Requires Pro plan.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateRequest();
    if (!auth.authenticated) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const supabase = getServiceClient();
    if (!supabase) {
      return NextResponse.json({ error: 'Not configured' }, { status: 500 });
    }

    // Plan check
    const { data: profile } = await supabase
      .from('profiles')
      .select('plan')
      .eq('id', auth.userId)
      .single();
    const userPlan = (profile?.plan || 'free') as Plan;
    if (!canAccessFeature(userPlan, 'integrations')) {
      return NextResponse.json({ error: 'Xero export requires a Pro plan.' }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const format = searchParams.get('format') || 'bills';
    const from = searchParams.get('from');
    const to = searchParams.get('to');
    const propertyId = searchParams.get('property_id');

    if (!['bills', 'bank', 'journal'].includes(format)) {
      return NextResponse.json({ error: 'Invalid format. Use: bills, bank, or journal' }, { status: 400 });
    }

    // Fetch properties for name mapping
    let propertiesQuery = supabase
      .from('properties')
      .select('id, name, property_type')
      .eq('user_id', auth.userId);
    
    if (propertyId) {
      propertiesQuery = propertiesQuery.eq('id', propertyId);
    }

    const { data: properties } = await propertiesQuery;
    const propertyMap = new Map((properties || []).map(p => [p.id, p.name]));
    const propertyTypeMap = new Map((properties || []).map(p => [p.id, p.property_type]));

    // Fetch expenses
    let expensesQuery = supabase
      .from('expenses')
      .select('date, amount, vendor, description, category, property_id, id')
      .eq('user_id', auth.userId)
      .order('date', { ascending: true });

    if (from) expensesQuery = expensesQuery.gte('date', from);
    if (to) expensesQuery = expensesQuery.lte('date', to);
    if (propertyId) expensesQuery = expensesQuery.eq('property_id', propertyId);

    const { data: expenses, error } = await expensesQuery;

    if (error) {
      console.error('Xero export query error:', error);
      return NextResponse.json({ error: 'Failed to fetch expenses' }, { status: 500 });
    }

    // Depreciation assets: which expenses are covered by an asset, and each year's depreciation.
    // Not date-filtered: a link counts whichever year the asset was placed in service.
    const { data: assetRows, error: assetError } = await supabase
      .from('depreciation_assets')
      .select('id, property_id, expense_id, name, asset_class, cost_basis, land_value, placed_in_service, recovery_years, bonus, disposed_on')
      .eq('user_id', auth.userId);
    if (assetError) {
      console.error('Xero export depreciation query error:', assetError);
      return NextResponse.json({ error: 'Failed to fetch depreciation schedules' }, { status: 500 });
    }
    const assets = (assetRows || []).map(a => ({
      ...a,
      cost_basis: Number(a.cost_basis),
      land_value: Number(a.land_value),
      recovery_years: Number(a.recovery_years),
    })) as (ScheduleAsset & { expense_id: string | null; name: string })[];
    // Mid-quarter elections change the yearly amounts. A failed read falls back to half-year.
    const { data: conventionRows, error: conventionError } = await supabase
      .from('depreciation_conventions')
      .select('tax_year, convention')
      .eq('user_id', auth.userId);
    if (conventionError) console.error('Xero export conventions query error:', conventionError);
    const elections = electionsFromRows(conventionRows);
    const linkedExpenseIds = new Set(assets.map(a => a.expense_id).filter((id): id is string => !!id));

    const depreciationEntries: XeroDepreciationEntry[] = [];
    for (const asset of assets) {
      if (propertyId && asset.property_id !== propertyId) continue;
      for (const row of scheduleForAsset(asset, elections)) {
        const date = `${row.year}-12-31`;
        if ((from && date < from) || (to && date > to) || row.total <= 0) continue;
        depreciationEntries.push({
          date,
          amount: row.total,
          property_name: propertyMap.get(asset.property_id) || 'Unknown Property',
          description: `${asset.name} - ${row.year} depreciation`,
        });
      }
    }

    if ((!expenses || expenses.length === 0) && !(format === 'journal' && depreciationEntries.length > 0)) {
      return NextResponse.json({ error: 'No expenses found for the selected criteria' }, { status: 404 });
    }

    // Map to Xero format. Improvements follow the Schedule E rules: de minimis (line 19),
    // or capitalized (linked to an asset, or over $2,500) and exported to a fixed asset account.
    const xeroExpenses: XeroExpense[] = (expenses || []).map(e => {
      const category = e.category || 'other';
      const amount = e.amount || 0;
      const scheduleELine = expenseScheduleELine(
        { id: e.id, amount, category: category as XeroExpenseCategory },
        (propertyTypeMap.get(e.property_id) as PropertyType | undefined) || 'str',
        linkedExpenseIds
      );
      const baseDescription = e.description || e.category || '';
      const treatment = category === 'improvement' ? improvementTreatment({ id: e.id, amount }, linkedExpenseIds) : null;
      return {
        date: e.date || '',
        amount,
        vendor: e.vendor || '',
        description: treatment === 'de_minimis'
          ? `${baseDescription} (${DE_MINIMIS_LABEL.toLowerCase()})`
          : treatment
            ? `${baseDescription} (capital improvement: depreciated, not expensed)`
            : baseDescription,
        category,
        property_name: propertyMap.get(e.property_id) || 'Unknown Property',
        schedule_e_line: scheduleELine ?? undefined,
        capitalized: category === 'improvement' && scheduleELine === null,
        reference: `HF-${e.id?.slice(0, 8) || ''}`,
      };
    });

    // Mortgage interest is a reclassification of part of the loan payment, not a separate cash
    // movement, so only the journal format includes it. Bills and bank files would double count it.
    const billsAndBankExpenses = xeroExpenses.filter(isCashExpense);

    // Generate CSV based on format
    let csv: string;
    let filename: string;
    const dateRange = from && to ? `_${from}_to_${to}` : from ? `_from_${from}` : to ? `_to_${to}` : '';

    switch (format) {
      case 'bank':
        csv = generateXeroBankStatementCSV(billsAndBankExpenses);
        filename = `hostfi_xero_bank_statement${dateRange}.csv`;
        break;
      case 'journal':
        csv = generateXeroJournalCSV(xeroExpenses, depreciationEntries);
        filename = `hostfi_xero_journal${dateRange}.csv`;
        break;
      case 'bills':
      default:
        csv = generateXeroBillsCSV(billsAndBankExpenses);
        filename = `hostfi_xero_bills${dateRange}.csv`;
        break;
    }

    return new NextResponse(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
      },
    });
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('Xero export error:', error);
    return NextResponse.json({ error: 'Export failed' }, { status: 500 });
  }
}
