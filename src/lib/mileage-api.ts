import { NextResponse } from 'next/server';
import type { ServerClient } from '@/lib/depreciation-api';
import { validateMileageInput, type MileageInput, type NormalizedMileage } from '@/lib/mileage';

/** Validates a trip against the user's own property (when one is given). Free on every plan, so no plan gate. */
export async function validateForUser(
  supabase: ServerClient,
  userId: string,
  input: MileageInput
): Promise<{ value: NormalizedMileage } | { response: NextResponse }> {
  let propertyFound = false;
  if (typeof input.property_id === 'string' && input.property_id !== '') {
    const { data: property } = await supabase
      .from('properties')
      .select('id')
      .eq('id', input.property_id)
      .eq('user_id', userId)
      .maybeSingle();
    propertyFound = Boolean(property);
  }
  const result = validateMileageInput(input, propertyFound);
  if (!result.ok) {
    return { response: NextResponse.json({ error: result.errors[0], errors: result.errors }, { status: 400 }) };
  }
  return { value: result.value };
}
