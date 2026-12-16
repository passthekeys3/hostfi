import { NextResponse } from 'next/server';
import type { createClient } from '@/lib/supabase/server';
import { canAccessFeature, type Plan } from '@/lib/feature-gates';
import { validateAssetInput, type AssetInput, type NormalizedAsset } from '@/lib/depreciation';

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
 */
export async function validateForUser(
  supabase: ServerClient,
  userId: string,
  input: AssetInput
): Promise<{ value: NormalizedAsset } | { response: NextResponse }> {
  let propertyType: 'str' | 'ltr' | 'primary' | 'arbitrage' | null = null;
  if (typeof input.property_id === 'string') {
    const { data: property } = await supabase
      .from('properties')
      .select('id, property_type')
      .eq('id', input.property_id)
      .eq('user_id', userId)
      .maybeSingle();
    propertyType = (property?.property_type as typeof propertyType) ?? null;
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
