/**
 * Matches a free-text property label from an imported CSV row (a listing
 * name, a property name or a city) to one of the user's properties. A match
 * is returned only when it is unambiguous; otherwise null, so the row is
 * shown as unmatched instead of being filed under the wrong property.
 */
export interface MatchableProperty {
  id: string;
  name: string;
  city?: string | null;
}

function norm(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function only<T extends MatchableProperty>(list: T[]): string | null {
  return list.length === 1 ? list[0].id : null;
}

export function matchPropertyByLabel<T extends MatchableProperty>(
  label: string | null | undefined,
  properties: T[]
): string | null {
  const text = norm(label);
  if (!text) return null;
  const named = properties.filter(p => norm(p.name));

  const exactName = named.filter(p => norm(p.name) === text);
  if (exactName.length > 0) return only(exactName);

  // The label contains a property name ("Lake House 2 - Airbnb"). When several
  // names fit, the longest one wins only if it is the single longest.
  const containsName = named.filter(p => text.includes(norm(p.name)));
  if (containsName.length > 0) {
    const longest = Math.max(...containsName.map(p => norm(p.name).length));
    return only(containsName.filter(p => norm(p.name).length === longest));
  }

  // A shortened label ("Cabin" for "Joshua Tree Cabin"), only for real words.
  if (text.length >= 3) {
    const partOfName = named.filter(p => norm(p.name).includes(text));
    if (partOfName.length > 0) return only(partOfName);
  }

  const withCity = properties.filter(p => norm(p.city));
  const exactCity = withCity.filter(p => norm(p.city) === text);
  if (exactCity.length > 0) return only(exactCity);
  return only(withCity.filter(p => text.includes(norm(p.city))));
}
