import { NextResponse } from 'next/server';
import { validatePermitInput, type NormalizedPermit, type PermitInput } from '@/lib/permits';
import type { ServerClient } from '@/lib/depreciation-api';
import { INACTIVE_PROPERTY_MESSAGE, isInactiveProperty } from '@/lib/property-status';

/**
 * Validates a permit against the user's own property. Returns the normalized row, or an error response to send back.
 * `currentPropertyId` is the property an existing permit is already on (editing): it may stay on an
 * inactive property, but a new permit, or one moved there, may not.
 */
export async function validateForUser(
  supabase: ServerClient,
  userId: string,
  input: PermitInput,
  currentPropertyId?: string | null
): Promise<{ value: NormalizedPermit } | { response: NextResponse }> {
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
  const result = validatePermitInput(input, propertyFound);
  if (!result.ok) {
    return { response: NextResponse.json({ error: result.errors[0], errors: result.errors }, { status: 400 }) };
  }
  return { value: result.value };
}
