import { NextResponse } from 'next/server';
import { canAccessFeature, type Plan } from '@/lib/feature-gates';
import {
  validateParticipationInput,
  type NormalizedParticipation,
  type ParticipationInput,
} from '@/lib/str-loophole';
import type { ServerClient } from '@/lib/depreciation-api';
import { INACTIVE_PROPERTY_MESSAGE, isInactiveProperty } from '@/lib/property-status';

/** The STR tracker is part of tax prep, so it has the same plan gate as the tax page. */
export async function requireTaxPlan(supabase: ServerClient, userId: string): Promise<NextResponse | null> {
  const { data: profile } = await supabase.from('profiles').select('plan').eq('id', userId).single();
  const plan = (profile?.plan || 'free') as Plan;
  if (!canAccessFeature(plan, 'tax-prep')) {
    return NextResponse.json({ error: 'The STR tax tracker requires a Pro plan.' }, { status: 403 });
  }
  return null;
}

/**
 * Validates a log entry against the user's own property.
 * `currentPropertyId` is the property an existing entry is already on (editing): it may stay on an
 * inactive property, but a new entry, or one moved there, may not.
 */
export async function validateForUser(
  supabase: ServerClient,
  userId: string,
  input: ParticipationInput,
  currentPropertyId?: string | null
): Promise<{ value: NormalizedParticipation } | { response: NextResponse }> {
  let propertyFound = false;
  if (typeof input.property_id === 'string') {
    const { data: property } = await supabase
      .from('properties')
      .select('id, status')
      .eq('id', input.property_id)
      .eq('user_id', userId)
      .maybeSingle();
    propertyFound = Boolean(property);
    if (isInactiveProperty(property) && input.property_id !== currentPropertyId) {
      return { response: NextResponse.json({ error: INACTIVE_PROPERTY_MESSAGE }, { status: 400 }) };
    }
  }
  const result = validateParticipationInput(input, propertyFound);
  if (!result.ok) {
    return { response: NextResponse.json({ error: result.errors[0], errors: result.errors }, { status: 400 }) };
  }
  return { value: result.value };
}
