import {
  extraPropertyQuantity,
  formatExtraPropertyPrice,
  includedProperties,
  type ExtraPropertyInterval,
  type PaidPlan,
} from '@/lib/extra-properties';

/**
 * Plain-language lines for the "confirm plan change" dialog. Pure and client-safe.
 */
export function planChangeSummary(params: {
  fromPlan: PaidPlan;
  toPlan: PaidPlan;
  fromInterval: ExtraPropertyInterval;
  toInterval: ExtraPropertyInterval;
  propertyCount: number | null;
  trialing: boolean;
}): string[] {
  const { fromPlan, toPlan, fromInterval, toInterval, propertyCount, trialing } = params;
  const lines: string[] = [];

  if (trialing && toPlan === 'business') {
    lines.push('Switching to Business ends your free trial. Your card is charged for Business now.');
  } else if (trialing) {
    lines.push('Your free trial continues. Nothing is charged until it ends.');
  } else {
    lines.push('The change is prorated on your next invoice: you get credit for the unused time on your current plan.');
  }

  if (propertyCount !== null) {
    const nextExtra = extraPropertyQuantity(toPlan, propertyCount);
    const currentExtra = extraPropertyQuantity(fromPlan, propertyCount);
    const noun = nextExtra === 1 ? 'property' : 'properties';
    if (nextExtra > 0) {
      lines.push(
        `You have ${propertyCount} properties: ${includedProperties(toPlan)} included, plus ${nextExtra} extra ${noun} at ` +
          `${formatExtraPropertyPrice(toPlan, toInterval)} each.`
      );
    } else if (currentExtra > 0) {
      lines.push(
        `${toPlan === 'business' ? 'Business' : 'Pro'} includes ${includedProperties(toPlan)} properties, ` +
          `so your extra-property charge goes away.`
      );
    }
  }

  if (fromInterval !== toInterval) {
    lines.push(toInterval === 'year' ? 'You will be billed yearly.' : 'You will be billed monthly.');
  }

  return lines;
}
