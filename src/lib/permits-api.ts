import { NextResponse } from 'next/server';
import { validatePermitInput, type NormalizedPermit, type PermitInput } from '@/lib/permits';
import type { ServerClient } from '@/lib/depreciation-api';

/** Validates a permit against the user's own property. Returns the normalized row, or an error response to send back. */
export async function validateForUser(
  supabase: ServerClient,
  userId: string,
  input: PermitInput
): Promise<{ value: NormalizedPermit } | { response: NextResponse }> {
  let propertyFound = false;
  if (typeof input.property_id === 'string') {
    const { data: property } = await supabase
      .from('properties')
      .select('id')
      .eq('id', input.property_id)
      .eq('user_id', userId)
      .maybeSingle();
    propertyFound = Boolean(property);
  }
  const result = validatePermitInput(input, propertyFound);
  if (!result.ok) {
    return { response: NextResponse.json({ error: result.errors[0], errors: result.errors }, { status: 400 }) };
  }
  return { value: result.value };
}
