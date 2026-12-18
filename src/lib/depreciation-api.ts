import { NextResponse } from 'next/server';
import type { createClient } from '@/lib/supabase/server';
import { canAccessFeature, type Plan } from '@/lib/feature-gates';
import {
  DEPRECIATION_CONVENTIONS,
  validateAssetInput,
  type AssetInput,
  type DepreciationConvention,
  type NormalizedAsset,
} from '@/lib/depreciation';
import { INACTIVE_PROPERTY_MESSAGE, isInactiveProperty } from '@/lib/property-status';

export type ServerClient = NonNullable<Awaited<ReturnType<typeof createClient>>>;

/** Depreciation is part of Schedule E prep, so it has the same plan gate as the tax page. */
export async function requireTaxPlan(supabase: ServerClient, userId: string): Promise<NextResponse | null> {
  const { data: profile } = await supabase.from('profiles').select('plan').eq('id', userId).single();
  const plan = (profile?.plan || 'free') as Plan;
  if (!canAccessFeature(plan, 'tax-prep')) {
    return NextResponse.json({ error: 'Depreciation schedules require a Pro plan.' }, { status: 403 });
  }
  return null;
}

/**
 * Validates an asset against the user's own property and expense.
 * Returns the normalized row, or an error response to send back.
 * `currentPropertyId` is the property an existing asset is already on (editing): it may stay on an
 * inactive property, but a new asset, or one moved there, may not.
 */
export async function validateForUser(
  supabase: ServerClient,
  userId: string,
  input: AssetInput,
  currentPropertyId?: string | null
): Promise<{ value: NormalizedAsset } | { response: NextResponse }> {
  let propertyType: 'str' | 'ltr' | 'primary' | 'arbitrage' | null = null;
  if (typeof input.property_id === 'string') {
    const { data: property } = await supabase
      .from('properties')
      .select('id, property_type, status')
      .eq('id', input.property_id)
      .eq('user_id', userId)
      .maybeSingle();
    propertyType = (property?.property_type as typeof propertyType) ?? null;
    if (isInactiveProperty(property) && input.property_id !== currentPropertyId) {
      return { response: NextResponse.json({ error: INACTIVE_PROPERTY_MESSAGE }, { status: 400 }) };
    }
  }

  const result = validateAssetInput(input, propertyType);
  if (!result.ok) {
    return { response: NextResponse.json({ error: result.errors[0], errors: result.errors }, { status: 400 }) };
  }

  if (result.value.expense_id) {
    const { data: expense } = await supabase
      .from('expenses')
      .select('id, property_id')
      .eq('id', result.value.expense_id)
      .eq('user_id', userId)
      .maybeSingle();
    if (!expense) {
      return { response: NextResponse.json({ error: 'Expense not found.' }, { status: 400 }) };
    }
    if (expense.property_id !== result.value.property_id) {
      return { response: NextResponse.json({ error: 'The expense belongs to a different property.' }, { status: 400 }) };
    }
  }
  return { value: result.value };
}

export interface ConventionInput {
  tax_year?: unknown;
  convention?: unknown;
}

/** Validate a per-year convention election. */
export function validateConventionInput(
  input: ConventionInput
): { ok: true; value: { tax_year: number; convention: DepreciationConvention } } | { ok: false; error: string } {
  const year = input.tax_year;
  if (typeof year !== 'number' || !Number.isInteger(year) || year < 1900 || year > 2100) {
    return { ok: false, error: 'Tax year must be a whole year between 1900 and 2100.' };
  }
  if (typeof input.convention !== 'string' || !(DEPRECIATION_CONVENTIONS as readonly string[]).includes(input.convention)) {
    return { ok: false, error: 'Convention must be half_year or mid_quarter.' };
  }
  return { ok: true, value: { tax_year: year, convention: input.convention as DepreciationConvention } };
}

/**
 * The user's convention elections. A failed read (for example the table is not
 * migrated yet) is logged and treated as no elections, so schedules still load.
 */
export async function loadConventionRows(
  supabase: ServerClient,
  userId: string
): Promise<Array<{ tax_year: number; convention: DepreciationConvention }>> {
  const { data, error } = await supabase
    .from('depreciation_conventions')
    .select('tax_year, convention')
    .eq('user_id', userId)
    .order('tax_year', { ascending: true });
  if (error) {
    console.error('Depreciation conventions read error:', error);
    return [];
  }
  return (data ?? []) as Array<{ tax_year: number; convention: DepreciationConvention }>;
}
