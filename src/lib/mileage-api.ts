import { NextResponse } from 'next/server';
import type { ServerClient } from '@/lib/depreciation-api';
import { validateMileageInput, type MileageInput, type NormalizedMileage } from '@/lib/mileage';
import { INACTIVE_PROPERTY_MESSAGE, isInactiveProperty } from '@/lib/property-status';

/**
 * Validates a trip against the user's own property (when one is given). Free on every plan, so no plan gate.
 * `currentPropertyId` is the property an existing trip is already on (editing): a trip may stay on an
 * inactive property, but a new trip, or one moved there, may not.
 */
export async function validateForUser(
  supabase: ServerClient,
  userId: string,
  input: MileageInput,
  currentPropertyId?: string | null
): Promise<{ value: NormalizedMileage } | { response: NextResponse }> {
  let propertyFound = false;
  if (typeof input.property_id === 'string' && input.property_id !== '') {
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
  const result = validateMileageInput(input, propertyFound);
  if (!result.ok) {
    return { response: NextResponse.json({ error: result.errors[0], errors: result.errors }, { status: 400 }) };
  }
  return { value: result.value };
}
