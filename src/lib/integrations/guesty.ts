/**
 * Guesty API client for HostFi integration
 * 
 * Auth: Client credentials OAuth2 flow
 * Base URL: https://open-api.guesty.com
 * Token endpoint: https://open-api.guesty.com/oauth2/token
 * Token TTL: 24 hours
 */

const GUESTY_TOKEN_URL = 'https://open-api.guesty.com/oauth2/token';
const GUESTY_API_BASE = 'https://open-api.guesty.com/v1';

// Per-credential token cache (keyed by client_id)
const tokenCache = new Map<string, { token: string; expiresAt: number }>();

/**
 * Get a valid Guesty access token using client credentials.
 * Caches tokens per client_id to support multiple users.
 */
export async function getGuestyToken(clientId?: string, clientSecret?: string): Promise<string> {
  const id = clientId || process.env.GUESTY_CLIENT_ID;
  const secret = clientSecret || process.env.GUESTY_CLIENT_SECRET;

  if (!id || !secret) {
    throw new Error('Guesty credentials not configured');
  }

  // Return cached token if still valid (with 5min buffer)
  const cached = tokenCache.get(id);
  if (cached && cached.expiresAt > Date.now() + 300_000) {
    return cached.token;
  }

  const res = await fetch(GUESTY_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: id,
      client_secret: secret,
    }),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Guesty token error (${res.status}): ${err}`);
  }

  const data = await res.json();
  tokenCache.set(id, {
    token: data.access_token,
    expiresAt: Date.now() + (data.expires_in * 1000),
  });

  return data.access_token;
}

/**
 * Make an authenticated request to the Guesty API
 */
async function guestyFetch(
  path: string,
  options: { method?: string; body?: unknown; params?: Record<string, string>; token?: string } = {}
) {
  const token = options.token || (await getGuestyToken());
  const url = new URL(`${GUESTY_API_BASE}${path}`);
  if (options.params) {
    Object.entries(options.params).forEach(([k, v]) => url.searchParams.set(k, v));
  }

  const res = await fetch(url.toString(), {
    method: options.method || 'GET',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Guesty API error (${res.status} ${path}): ${err}`);
  }

  return res.json();
}

// ============================================================================
// Listings
// ============================================================================

export interface GuestyListing {
  _id: string;
  title: string;
  nickname?: string;
  address: {
    street?: string;
    city?: string;
    state?: string;
    zipcode?: string;
    country?: string;
    full?: string;
    lat?: number;
    lng?: number;
  };
  bedrooms: number;
  bathrooms: number;
  accommodates: number;
  propertyType: string;
  roomType?: string;
  active: boolean;
  picture?: {
    thumbnail?: string;
    regular?: string;
  };
  prices?: {
    basePrice?: number;
    cleaningFee?: number;
    currency?: string;
  };
}

export async function getListings(
  limit = 100,
  skip = 0,
  token?: string
): Promise<{ results: GuestyListing[]; count: number }> {
  return guestyFetch('/listings', {
    params: { limit: String(limit), skip: String(skip) },
    token,
  });
}

// ============================================================================
// Reservations
// ============================================================================

export interface GuestyReservation {
  _id: string;
  listingId: string;
  confirmationCode?: string;
  guest?: {
    fullName?: string;
    email?: string;
    phone?: string;
  };
  checkIn: string;
  checkOut: string;
  status: string; // confirmed, canceled, checked_in, checked_out, inquiry
  nightsCount?: number;
  money?: {
    hostPayout?: number;
    totalPaid?: number;
    fareAccommodation?: number;
    fareCleaning?: number;
    hostServiceFee?: number;
    currency?: string;
  };
  source?: string;
  createdAt?: string;
}

export async function getReservations(
  params: { limit?: number; skip?: number; checkInFrom?: string; checkInTo?: string; listingId?: string; token?: string } = {}
): Promise<{ results: GuestyReservation[]; count: number }> {
  const queryParams: Record<string, string> = {
    limit: String(params.limit || 25),
    skip: String(params.skip || 0),
  };
  if (params.checkInFrom) queryParams['checkIn[$gte]'] = params.checkInFrom;
  if (params.checkInTo) queryParams['checkIn[$lte]'] = params.checkInTo;
  if (params.listingId) queryParams.listingId = params.listingId;

  return guestyFetch('/reservations', { params: queryParams, token: params.token });
}

// ============================================================================
// Mapping helpers (Guesty → HostFi)
// ============================================================================

/**
 * Map a Guesty listing to HostFi property fields
 */
export function mapListingToProperty(listing: GuestyListing) {
  const addr = listing.address || {};
  // Parse street into line1 (Guesty format: "Street Name Number")
  const street = addr.street || '';

  return {
    name: listing.nickname || listing.title || 'Unnamed Property',
    address_line1: street || 'Address pending',
    city: addr.city || 'Unknown',
    state: abbreviateState(addr.state || 'NA'),
    zip: addr.zipcode?.replace(/-\d+$/, '') || '00000', // strip +4 zip
    property_type: mapPropertyType(listing.propertyType, listing.roomType),
    bedrooms: listing.bedrooms || 1,
    bathrooms: listing.bathrooms || 1,
    status: listing.active ? 'active' : 'inactive',
    guesty_listing_id: listing._id,
  };
}

/** Statuses of a stay that is going ahead, so its payout counts as revenue. */
export const GUESTY_CONFIRMED = ['confirmed', 'checked_in', 'checked_out'];

/**
 * Map a Guesty reservation to HostFi revenue fields
 */
export function mapReservationToRevenue(reservation: GuestyReservation, propertyId: string) {
  const money = reservation.money || {};
  return {
    property_id: propertyId,
    platform: mapSource(reservation.source),
    source: 'api_sync',
    guest_name: reservation.guest?.fullName || 'Guest',
    amount: money.hostPayout || money.fareAccommodation || 0,
    platform_fee: money.hostServiceFee || 0,
    date: reservation.checkIn?.split('T')[0] || '',
    check_in: reservation.checkIn?.split('T')[0] || '',
    check_out: reservation.checkOut?.split('T')[0] || '',
    nights: reservation.nightsCount || null,
    confirmation_code: reservation.confirmationCode || '',
    payout_date: null,
    guesty_reservation_id: reservation._id,
  };
}

function mapPropertyType(guestyType: string, roomType?: string): string {
  const t = (guestyType || '').toLowerCase();
  if (t.includes('apartment') || t.includes('condo') || roomType?.toLowerCase().includes('entire')) return 'str';
  if (t.includes('house') || t.includes('villa') || t.includes('cabin')) return 'str';
  return 'str'; // Default to STR for Guesty properties
}

function mapSource(source?: string): string {
  if (!source) return 'other';
  const s = source.toLowerCase();
  if (s.includes('airbnb')) return 'airbnb';
  if (s.includes('vrbo') || s.includes('homeaway')) return 'vrbo';
  if (s.includes('booking')) return 'booking_com';
  if (s.includes('direct')) return 'direct';
  return 'other';
}

function abbreviateState(state: string): string {
  const map: Record<string, string> = {
    'alabama': 'AL', 'alaska': 'AK', 'arizona': 'AZ', 'arkansas': 'AR', 'california': 'CA',
    'colorado': 'CO', 'connecticut': 'CT', 'delaware': 'DE', 'florida': 'FL', 'georgia': 'GA',
    'hawaii': 'HI', 'idaho': 'ID', 'illinois': 'IL', 'indiana': 'IN', 'iowa': 'IA',
    'kansas': 'KS', 'kentucky': 'KY', 'louisiana': 'LA', 'maine': 'ME', 'maryland': 'MD',
    'massachusetts': 'MA', 'michigan': 'MI', 'minnesota': 'MN', 'mississippi': 'MS', 'missouri': 'MO',
    'montana': 'MT', 'nebraska': 'NE', 'nevada': 'NV', 'new hampshire': 'NH', 'new jersey': 'NJ',
    'new mexico': 'NM', 'new york': 'NY', 'north carolina': 'NC', 'north dakota': 'ND', 'ohio': 'OH',
    'oklahoma': 'OK', 'oregon': 'OR', 'pennsylvania': 'PA', 'rhode island': 'RI', 'south carolina': 'SC',
    'south dakota': 'SD', 'tennessee': 'TN', 'texas': 'TX', 'utah': 'UT', 'vermont': 'VT',
    'virginia': 'VA', 'washington': 'WA', 'west virginia': 'WV', 'wisconsin': 'WI', 'wyoming': 'WY',
    'district of columbia': 'DC',
  };
  if (state.length === 2) return state.toUpperCase();
  return map[state.toLowerCase()] || state.slice(0, 2).toUpperCase();
}
