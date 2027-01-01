import 'server-only';

import { unstable_cache, revalidateTag } from 'next/cache';
import { isEventBannerType } from '@/lib/event-banners';
import { getCurrentUserId } from '@/lib/auth-helpers';
import { createClient as createServerClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { createClient as createSupabaseClient, type SupabaseClient } from '@supabase/supabase-js';
import { Event, EventReview, Host, HostExternalLink, ReviewActivityHighlight, ReviewReply, Venue } from '@/lib/utils';
import { HostType, normalizeHostType } from '@/lib/host-types';
import { buildSeriesRrule, type RecurrenceOptions } from '@/lib/recurrence-options';
import { generateRecurringEvents } from '@/lib/recurrence';
import { getBoroughFromAddress } from '@/lib/utils';
import { isBeforeEventStart, isUpcoming } from '@/lib/date-utils';

type CatalogData = {
  events: Event[];
  hosts: Host[];
  venues: Venue[];
};

let cacheableSupabaseClient: SupabaseClient | null = null;

function getCacheableSupabaseClient(): SupabaseClient {
  if (cacheableSupabaseClient) {
    return cacheableSupabaseClient;
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!url || !key) {
    throw new Error('Missing Supabase env vars for cached catalog client');
  }

  cacheableSupabaseClient = createSupabaseClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  return cacheableSupabaseClient;
}

function getServiceRoleSupabaseClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!url || !serviceRoleKey) {
    return null;
  }

  return createSupabaseClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function splitDbDateTime(value: unknown): { date: string; time: string } {
  if (!value) {
    return { date: '', time: '' };
  }

  const rawValue = String(value).trim();

  const raw = rawValue.replace('T', ' ');
  const [datePart = '', timeWithZone = ''] = raw.split(' ');
  const timeNoMs = timeWithZone.split('.')[0] ?? '';
  const timePart = timeNoMs.split('+')[0]?.split('-')[0]?.replace('Z', '') ?? '';
  return { date: datePart, time: timePart };
}

function inferPlatformFromUrl(url: string): string {
  const normalized = url.toLowerCase();
  if (normalized.includes('soundcloud.com')) return 'soundcloud';
  if (normalized.includes('youtube.com') || normalized.includes('youtu.be')) return 'youtube';
  if (normalized.includes('spotify.com')) return 'spotify';
  if (normalized.includes('instagram.com')) return 'instagram';
  if (normalized.includes('mixcloud.com')) return 'mixcloud';
  return 'website';
}

function normalizeHostLinks(value: unknown): HostExternalLink[] {
  if (Array.isArray(value)) {
    const links: HostExternalLink[] = [];

    for (const entry of value) {
      if (!entry) continue;

      if (typeof entry === 'string') {
        const trimmed = entry.trim();
        if (!trimmed) continue;
        links.push({ url: trimmed, type: inferPlatformFromUrl(trimmed) });
        continue;
      }

      const candidate = entry as { url?: unknown; type?: unknown; embed_code?: unknown };
      const url = String(candidate.url ?? '').trim();
      if (!url) continue;
      const type = String(candidate.type ?? '').trim() || inferPlatformFromUrl(url);
      const embed_code = String(candidate.embed_code ?? '').trim();

      links.push({
        url,
        type,
        embed_code,
      });
    }

    return links;
  }

  const raw = String(value ?? '').trim();
  if (!raw) {
    return [];
  }

  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return normalizeHostLinks(parsed);
    }
  } catch {
    // Fallback to plain parsing below
  }

  if (raw.startsWith('[') && raw.endsWith(']')) {
    const matches = Array.from(raw.matchAll(/'([^']+)'|"([^"]+)"/g))
      .map((match) => (match[1] ?? match[2] ?? '').trim())
      .filter(Boolean);

    if (matches.length > 0) {
      return matches.map((url) => ({ url, platform: inferPlatformFromUrl(url) }));
    }
  }

  const separator = raw.includes('|') ? '|' : ',';
  return raw
    .split(separator)
    .map((entry) => entry.trim().replace(/^['"]|['"]$/g, ''))
    .filter(Boolean)
    .map((url) => ({ url, platform: inferPlatformFromUrl(url) }));
}

function normalizeStringList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((entry) => String(entry).trim()).filter(Boolean);
  }

  const raw = String(value ?? '').trim();
  if (!raw) {
    return [];
  }

  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return normalizeStringList(parsed);
    }
  } catch {
    // Fall through to delimiter-based parsing
  }

  if (raw.startsWith('[') && raw.endsWith(']')) {
    const matches = Array.from(raw.matchAll(/'([^']+)'|"([^"]+)"/g))
      .map((match) => (match[1] ?? match[2] ?? '').trim())
      .filter(Boolean);

    if (matches.length > 0) {
      return matches;
    }
  }

  const separator = raw.includes('|') ? '|' : ',';
  return raw
    .split(separator)
    .map((entry) => entry.trim().replace(/^['"]|['"]$/g, ''))
    .filter(Boolean);
}

export async function getRelatedEvents(eventId: string): Promise<Event[]> {
  // get events similar in date and location to the current event
  const allEvents = await getCachedEvents(false);
  const currentEvent = allEvents.find((event) => event.id === eventId);
  const loc = currentEvent ? getBoroughFromAddress(currentEvent.location) : null;
  if (!currentEvent) {
    return [];
  }

  const currentEventDate = new Date(`${currentEvent.startdate} ${currentEvent.starttime}`);
  const related = allEvents
    .filter((event) => event.id !== eventId)
    .map((event) => {
      const eventDate = new Date(`${event.startdate} ${event.starttime}`);
      const dateDiff = Math.abs(eventDate.getTime() - currentEventDate.getTime());
      const locationMatch = getBoroughFromAddress(event.location) === loc;
      return { event, score: dateDiff + (locationMatch ? 0 : 1000) };
    })
    .sort((a, b) => a.score - b.score)
    .slice(0, 5)
    .map(({ event }) => event);

  return related;
}

async function fetchCatalogFromSupabase(): Promise<CatalogData> {
  const supabase = getCacheableSupabaseClient();

  const [eventsRes, venuesRes, hostsRes, eventHostsRes] = await Promise.all([
    supabase
      .from('Events')
      .select('id,title,start,end,location,description,price,flyer_url,external_url,google_cal_id,series_id,host_override,banner_type,banner_note')
      .eq('cancelled', false)
      .order('start', { ascending: true }),
    supabase.from('Venues').select('id,name,address,type,bio,image_url,external_url').eq('status', 'approve').order('name'),
    supabase.from('Hosts').select('id,name,bio,image_url,host_type,genres').eq('status', 'approve').order('name'),
    supabase.from('event_hosts').select('event_id,host_id'),
  ]);

  if (eventsRes.error) throw eventsRes.error;
  if (venuesRes.error) throw venuesRes.error;
  if (hostsRes.error) throw hostsRes.error;
  if (eventHostsRes.error) throw eventHostsRes.error;
  const venueRows = venuesRes.data ?? [];
  const hostRows = hostsRes.data ?? [];
  const eventRows = eventsRes.data ?? [];
  const eventHostRows = eventHostsRes.data ?? [];

  const hostLinksByHostId = new Map<number, HostExternalLink[]>();
  try {
    const { data, error } = await supabase
      .from('host_media')
      .select('host_id,embed_code,type,link');

    if (!error && data) {
      for (const row of data) {
        const hostId = Number((row as any).host_id);
        const url = String((row as any).link ?? '').trim();
        if (Number.isNaN(hostId) || !url) continue;

        const existing = hostLinksByHostId.get(hostId) ?? [];
        const embed_code = String((row as any).embed_code ?? '').trim();
        const label = String((row as any).type ?? '').trim() || inferPlatformFromUrl(url);

        existing.push({
          type: label,
          embed_code,
          url,
        });
        hostLinksByHostId.set(hostId, existing);
      }
    }
  } catch {
    // Optional table; keep host links empty when unavailable.
  }

  const venueNameById = new Map<number, string>(
    venueRows
      .map((row: any) => [Number(row.id), row.name] as const)
      .filter(([id]) => !Number.isNaN(id))
  );

  const hostNameById = new Map<number, string>(
    hostRows
      .map((row: any) => [Number(row.id), row.name] as const)
      .filter(([id]) => !Number.isNaN(id))
  );

  const hostGenresById = new Map<number, string[]>(
    hostRows
      .map((row: any) => [Number(row.id), normalizeStringList(row.genres)] as const)
      .filter(([id]) => !Number.isNaN(id))
  );
  const hostTypeById = new Map<number, HostType | null>(
    hostRows
      .map((row: any) => [Number(row.id), normalizeHostType(row.host_type)] as const)
      .filter(([id]) => !Number.isNaN(id))
  );

  const hostIdsByEventId = new Map<number, number[]>();
  for (const row of eventHostRows) {
    const eventId = Number((row as any).event_id);
    const hostId = Number((row as any).host_id);

    if (Number.isNaN(eventId) || Number.isNaN(hostId)) continue;

    const existing = hostIdsByEventId.get(eventId) ?? [];
    existing.push(hostId);
    hostIdsByEventId.set(eventId, existing);
  }

  // Recurring occurrences inherit their series host unless explicitly overridden.
  const seriesIds = [...new Set(eventRows.map((r: any) => r.series_id).filter(Boolean))];
  if (seriesIds.length > 0) {
    const { data: seriesRows, error: seriesError } = await supabase
      .from('EventSeries')
      .select('id,host_id')
      .in('id', seriesIds);
    if (seriesError) throw seriesError;

    const hostIdBySeriesId = new Map<string, number>(
      (seriesRows ?? [])
        .filter((s: any) => s.host_id != null)
        .map((s: any) => [String(s.id), Number(s.host_id)] as const)
    );
    for (const row of eventRows as any[]) {
      const seriesHostId = row.series_id && !row.host_override ? hostIdBySeriesId.get(String(row.series_id)) : undefined;
      if (seriesHostId === undefined) continue;
      const existing = hostIdsByEventId.get(Number(row.id)) ?? [];
      if (!existing.includes(seriesHostId)) existing.push(seriesHostId);
      hostIdsByEventId.set(Number(row.id), existing);
    }
  }

  const events: Event[] = eventRows.map((row: any) => {
    const { date: startdate, time: starttime } = splitDbDateTime(row.start);
    const { date: enddate, time: endtime } = splitDbDateTime(row.end);
    const numericLocationId = Number(row.location);
    const mappedHostIds = hostIdsByEventId.get(Number(row.id)) ?? [];
    const hostGenres = Array.from(
      new Set(
        mappedHostIds.flatMap((id) => hostGenresById.get(id) ?? [])
      )
    );

    return {
      id: String(row.id),
      title: row.title ?? '',
      startdate,
      starttime,
      enddate,
      endtime,
      locationid: Number.isNaN(numericLocationId) ? '' : String(numericLocationId),
      location: venueNameById.get(numericLocationId) ?? '',
      description: row.description ?? '',
      price:
        row.price === null || row.price === undefined || Number.isNaN(Number(row.price))
          ? undefined
          : Number(row.price),
      imageurl: row.flyer_url ?? undefined,
      externallink: row.external_url ?? undefined,
      hostIDs: mappedHostIds.map((id) => String(id)),
      hostNames: mappedHostIds.map((id) => hostNameById.get(id) ?? 'Unknown Host'),
      hostTypes: mappedHostIds.map((id) => hostTypeById.get(id) ?? null),
      hostGenres,
      series_id: row.series_id ? String(row.series_id) : undefined,
      banner: isEventBannerType(row.banner_type) ? row.banner_type : undefined,
      bannerNote: row.banner_note ? String(row.banner_note) : undefined,
    };
  });

  const venues: Venue[] = venueRows.map((row: any) => ({
    id: String(row.id),
    name: row.name,
    address: row.address ?? '',
    type: row.type ?? '',
    bio: row.bio ?? '',
    website: row.external_url ?? '',
    photourls: row.image_url ?? '',
  }));

  const hosts: Host[] = hostRows.map((row: any) => ({
    id: String(row.id),
    name: row.name,
    bio: row.bio ?? '',
    photoUrl: row.image_url ?? '',
    host_type: normalizeHostType(row.host_type) ?? 'DJ',
    genres: normalizeStringList(row.genres),
  }));

  return { events, hosts, venues };
}

const getCachedCatalogInternal = unstable_cache(fetchCatalogFromSupabase, ['supabase-catalog-v5'], {
  revalidate: 300,
  tags: ['catalog', 'events', 'hosts', 'venues'],
});

export async function getCachedCatalog(): Promise<CatalogData> {
  return getCachedCatalogInternal();
}

export async function getCachedEvents(
  onlyUpcoming = true,
  venueId?: string | number,
  hostId?: string | number
): Promise<Event[]> {
  const [catalog, pendingReviewEventIds] = await Promise.all([
      getCachedCatalog(),
      getPendingReviewEventIds(),
    ]);
    const events = catalog.events.filter((event) => !pendingReviewEventIds.has(String(event.id)));

  let filtered = events;

  if (venueId) {
    filtered = filtered.filter((event) => event.locationid === venueId.toString());
  }

  if (hostId) {
    filtered = filtered.filter((event) => event.hostIDs?.some((id) => id === hostId.toString()));
  }

  if (!onlyUpcoming) {
    return filtered;
  }

  return filtered.filter((event) => isUpcoming(event));
}

export async function getPendingReviewEventIds(): Promise<Set<string>> {
  const supabase = getServiceRoleSupabaseClient() ?? getCacheableSupabaseClient();
  const { data, error } = await supabase
    .from('pending_events')
    .select('event_id')
    .eq('exclude', false)
    .not('event_id', 'is', null);

  if (error) throw error;
  return new Set((data ?? []).map((row: { event_id: number | string }) => String(row.event_id)));
}

export async function getCachedHosts(): Promise<Host[]> {
  const { hosts } = await getCachedCatalog();
  return hosts;
}

export async function getCachedVenues(): Promise<Venue[]> {
  const { venues } = await getCachedCatalog();
  return venues;
}

export function revalidateCatalogCache(): void {
  revalidateTag('catalog', 'max');
  revalidateTag('events', 'max');
  revalidateTag('hosts', 'max');
  revalidateTag('venues', 'max');
}

export async function getEvents(
  onlyUpcoming = true,
  venueId?: string | number,
  hostId?: string | number,
  forceRefresh = false
): Promise<Event[]> {
  if (forceRefresh) {
    revalidateCatalogCache();
  }
  return getCachedEvents(onlyUpcoming, venueId, hostId);
}

export async function getEventById(eventId: string): Promise<Event | null> {
  const events = await getCachedEvents(false);
  return events.find((event) => event.id === eventId) ?? null;
}

export async function getEventByIdIncludingPending(eventId: string): Promise<Event | null> {
  const { events } = await getCachedCatalog();
  return events.find((event) => event.id === eventId) ?? null;
}

/** The author's id, left out of anonymous reviews unless the viewer wrote them. */
export function visibleAuthorId(
  row: { user_id: string; privacy_level: string },
  viewerId: string | null
): string | undefined {
  return row.privacy_level === 'anonymous' && row.user_id !== viewerId ? undefined : row.user_id;
}

export async function getEventReviews(eventId: string): Promise<EventReview[]> {
  try {
    const supabase = await createServerClient();
    const viewerId = await getCurrentUserId();
    const reviewsQuery = supabase
      .from('Reviews')
      .select('id, event_id, user_id, privacy_level, created_at, entity_type, entity_id, rating, comment, ReviewMedia(storage_path)')
      .eq('event_id', Number(eventId));
    // Private reviews are only sent to their author.
    const { data, error } = await (viewerId
      ? reviewsQuery.or(`privacy_level.neq.private,user_id.eq.${viewerId}`)
      : reviewsQuery.neq('privacy_level', 'private'))
      .order('created_at', { ascending: false });

    if (error) throw error;

    const venues = await getCachedVenues();
    const venueMap = new Map(venues.map((venue) => [String(venue.id), venue.name]));

    const hosts = await getCachedHosts();
    const hostMap = new Map(hosts.map((host) => [String(host.id), host.name]));

    const event = await getEventById(eventId);
    const eventName = event ? event.title : 'Unknown Event';

    const userIds = Array.from(new Set((data ?? []).map((row: any) => row.user_id)));
    const users = await Promise.all(userIds.map((id) => getUserById(id)));
    const userMap = new Map(users.map((user) => [user?.id, user?.username]));

    // Group rows by user + 1-minute bucket
    // Floor created_at to the nearest minute so rows submitted within
    // the same 60-second window share the same key.
    const getGroupKey = (row: any): string => {
      const ms = new Date(row.created_at).getTime();
      const minuteBucket = Math.floor(ms / 60_000); // unix minute
      return `${row.user_id}-${minuteBucket}`;
    };

    const reviewsByKey = new Map<string, EventReview>();

    const rows = data ?? [];
    // Process event comments first so mainComment + mediaPaths are set
    // before venue/host rows potentially create the group entry
    const ordered = [
      ...rows.filter((r: any) => r.entity_type === 'event'),
      ...rows.filter((r: any) => r.entity_type === 'venue'),
      ...rows.filter((r: any) => r.entity_type === 'host'),
    ];

    for (const row of ordered) {
      const key = getGroupKey(row);
      const mediaPaths: string[] = (row.ReviewMedia ?? []).map((m: any) => m.storage_path);

      if (!reviewsByKey.has(key)) {
        reviewsByKey.set(key, {
          id: String(row.id),
          eventName,
          eventId: String(row.event_id),
          userId: visibleAuthorId(row, viewerId),
          username: row.privacy_level === 'anonymous' ? 'Anonymous' : (userMap.get(row.user_id) ?? row.user_id),
          dateSubmitted: row.created_at,
          isPreEvent: event ? isBeforeEventStart(event, row.created_at) : false,
          privacyLevel: row.privacy_level,
          mainComment: '',
          mediaPaths: [],
          venueReview: undefined,
          djReviews: [],
        });
      }

      const review = reviewsByKey.get(key)!;

      if (row.entity_type === 'event') {
        review.mainComment = row.comment;
        review.rating = Number(row.rating) || 0;
        // Media is attached to the event-level review row
        review.mediaPaths = mediaPaths;
      } else if (row.entity_type === 'venue') {
        review.venueReview = {
          venueId: String(row.entity_id),
          venueName: venueMap.get(String(row.entity_id)) ?? 'Unknown Venue',
          rating: row.rating,
          comments: row.comment,
        };
      } else if (row.entity_type === 'host') {
        review.djReviews?.push({
          djId: String(row.entity_id),
          djName: hostMap.get(String(row.entity_id)) ?? 'Unknown Host',
          rating: row.rating,
          comments: row.comment,
        });
      }
    }

    return Array.from(reviewsByKey.values());
  } catch (error) {
    console.error('Error fetching event reviews from Supabase:', error);
    return [];
  }
}


export async function getUserReviews(userId: string, includeAnon: boolean): Promise<EventReview[]> {
  try {
    const supabase = await createServerClient();
    var data, error;
    if (includeAnon) {
      const result = await supabase
        .from('Reviews')
        .select('id, event_id, user_id, privacy_level, created_at, entity_type, entity_id, rating, comment, ReviewMedia(storage_path)')
        .eq('user_id', userId)
        .order('created_at', { ascending: false });
      data = result.data;
      error = result.error;
    } else {
      const result = await supabase
        .from('Reviews')
        .select('id, event_id, user_id, privacy_level, created_at, entity_type, entity_id, rating, comment, ReviewMedia(storage_path)')
        .eq('user_id', userId)
        .eq('privacy_level', 'public')
        .order('created_at', { ascending: false });
      data = result.data;
      error = result.error;
    }

    if (error) throw error;

    const venues = await getCachedVenues();
    const venueMap = new Map(venues.map((venue) => [String(venue.id), venue.name]));

    const hosts = await getCachedHosts();
    const hostMap = new Map(hosts.map((host) => [String(host.id), host.name]));

    const events = await getCachedEvents(false);
    const eventMap = new Map(events.map((event) => [String(event.id), event.title]));

    // Group rows by user + 1-minute bucket
    // Floor created_at to the nearest minute so rows submitted within
    // the same 60-second window share the same key.
    const getGroupKey = (row: any): string => {
      const ms = new Date(row.created_at).getTime();
      const minuteBucket = Math.floor(ms / 60_000); // unix minute
      return `${row.user_id}-${minuteBucket}`;
    };

    const reviewsByKey = new Map<string, EventReview>();

    const rows = data ?? [];
    // Process event comments first so mainComment + mediaPaths are set
    // before venue/host rows potentially create the group entry
    const ordered = [
      ...rows.filter((r: any) => r.entity_type === 'event'),
      ...rows.filter((r: any) => r.entity_type === 'venue'),
      ...rows.filter((r: any) => r.entity_type === 'host'),
    ];

    for (const row of ordered) {
      const key = getGroupKey(row);
      const mediaPaths: string[] = (row.ReviewMedia ?? []).map((m: any) => m.storage_path);
      const username = await getUserById(userId);
      if (!reviewsByKey.has(key)) {
        reviewsByKey.set(key, {
          id: String(row.id),
          eventName: eventMap.get(String(row.event_id))??"Unknown Event",
          eventId: String(row.event_id),
          userId: row.user_id,
          username: username.username,
          dateSubmitted: row.created_at,
          privacyLevel: row.privacy_level,
          mainComment: '',
          mediaPaths: [],
          venueReview: undefined,
          djReviews: [],
        });
      }

      const review = reviewsByKey.get(key)!;

      if (row.entity_type === 'event') {
        review.mainComment = row.comment;
        review.rating = Number(row.rating) || 0;
        // Media is attached to the event-level review row
        review.mediaPaths = mediaPaths;
      } else if (row.entity_type === 'venue') {
        review.venueReview = {
          venueId: String(row.entity_id),
          venueName: venueMap.get(String(row.entity_id)) ?? 'Unknown Venue',
          rating: row.rating,
          comments: row.comment,
        };
      } else if (row.entity_type === 'host') {
        review.djReviews?.push({
          djId: String(row.entity_id),
          djName: hostMap.get(String(row.entity_id)) ?? 'Unknown Host',
          rating: row.rating,
          comments: row.comment,
        });
      }
    }

    return Array.from(reviewsByKey.values());
  } catch (error) {
    console.error('Error fetching event reviews from Supabase:', error);
    return [];
  }
}

/** Public review feed across all events, excluding private reviews (anonymous ones keep the username hidden). */
export async function getPublicReviewFeed(limit: number = 60): Promise<EventReview[]> {
  try {
    const supabase = await createServerClient();
    const viewerId = await getCurrentUserId();
    // Over-fetch rows since venue/host sub-reviews get grouped into fewer event-level cards.
    const { data, error } = await supabase
      .from('Reviews')
      .select('id, event_id, user_id, privacy_level, created_at, entity_type, entity_id, rating, comment, ReviewMedia(storage_path)')
      .neq('privacy_level', 'private')
      .order('created_at', { ascending: false })
      .limit(limit * 4);

    if (error) throw error;

    const venues = await getCachedVenues();
    const venueMap = new Map(venues.map((venue) => [String(venue.id), venue.name]));

    const hosts = await getCachedHosts();
    const hostMap = new Map(hosts.map((host) => [String(host.id), host.name]));

    const events = await getCachedEvents(false);
    const eventMap = new Map(events.map((event) => [String(event.id), event.title]));
    const eventImageMap = new Map(events.map((event) => [String(event.id), event.imageurl]));
    const eventById = new Map(events.map((event) => [String(event.id), event]));
    const rows = data ?? [];
    const userIds = Array.from(new Set(rows.map((row: any) => row.user_id).filter(Boolean)));
    let usernameById = new Map<string, string>();
    if (userIds.length > 0) {
      const { data: profiles, error: profilesError } = await supabase
        .from('profiles')
        .select('id, username')
        .in('id', userIds);

      if (profilesError) throw profilesError;
      usernameById = new Map(
        (profiles ?? []).map((profile: any) => [String(profile.id), String(profile.username ?? 'Someone')])
      );
    }

    // Group rows by user + event + 1-minute bucket, same convention as getEventReviews.
    const getGroupKey = (row: any): string => {
      const ms = new Date(row.created_at).getTime();
      const minuteBucket = Math.floor(ms / 60_000);
      return `${row.user_id}-${row.event_id}-${minuteBucket}`;
    };

    const reviewsByKey = new Map<string, EventReview>();
    const ordered = [
      ...rows.filter((r: any) => r.entity_type === 'event'),
      ...rows.filter((r: any) => r.entity_type === 'venue'),
      ...rows.filter((r: any) => r.entity_type === 'host'),
    ];

    for (const row of ordered) {
      const key = getGroupKey(row);
      const mediaPaths: string[] = (row.ReviewMedia ?? []).map((m: any) => m.storage_path);

      if (!reviewsByKey.has(key)) {
        reviewsByKey.set(key, {
          id: String(row.id),
          eventName: eventMap.get(String(row.event_id)) ?? 'Unknown Event',
          eventId: String(row.event_id),
          eventImageUrl: eventImageMap.get(String(row.event_id)) || undefined,
          userId: visibleAuthorId(row, viewerId),
          username: row.privacy_level === 'anonymous' ? 'Anonymous' : (usernameById.get(String(row.user_id)) ?? 'Someone'),
          dateSubmitted: row.created_at,
          isPreEvent: eventById.has(String(row.event_id))
            ? isBeforeEventStart(eventById.get(String(row.event_id))!, row.created_at)
            : false,
          privacyLevel: row.privacy_level,
          mainComment: '',
          mediaPaths: [],
          venueReview: undefined,
          djReviews: [],
        });
      }

      const review = reviewsByKey.get(key)!;

      if (row.entity_type === 'event') {
        review.mainComment = row.comment;
        review.rating = Number(row.rating) || 0;
        review.mediaPaths = mediaPaths;
      } else if (row.entity_type === 'venue') {
        review.venueReview = {
          venueId: String(row.entity_id),
          venueName: venueMap.get(String(row.entity_id)) ?? 'Unknown Venue',
          rating: row.rating,
          comments: row.comment,
        };
      } else if (row.entity_type === 'host') {
        review.djReviews?.push({
          djId: String(row.entity_id),
          djName: hostMap.get(String(row.entity_id)) ?? 'Unknown Host',
          rating: row.rating,
          comments: row.comment,
        });
      }
    }

    return Array.from(reviewsByKey.values())
      .sort((a, b) => Date.parse(b.dateSubmitted) - Date.parse(a.dateSubmitted))
      .slice(0, limit);
  } catch (error) {
    console.error('Error fetching public review feed from Supabase:', error);
    return [];
  }
}

export async function getReviewActivityHighlights(): Promise<ReviewActivityHighlight[]> {
  try {
    const supabase = await createServerClient();
    const { count, error: countError } = await supabase
      .from('Reviews')
      .select('id', { count: 'exact', head: true })
      .neq('privacy_level', 'private')
      .in('entity_type', ['host', 'venue']);

    if (countError) throw countError;
    if (!count) return [];

    const pageSize = 1000;
    const pageOffsets = Array.from({ length: Math.ceil(count / pageSize) }, (_, index) => index * pageSize);
    const pages = await Promise.all(pageOffsets.map((offset) =>
      supabase
        .from('Reviews')
        .select('id, event_id, user_id, privacy_level, created_at, entity_type, entity_id, rating, comment')
        .neq('privacy_level', 'private')
        .in('entity_type', ['host', 'venue'])
        .order('created_at', { ascending: false })
        .range(offset, offset + pageSize - 1)
    ));

    const rows = pages.flatMap((page) => {
      if (page.error) throw page.error;
      return page.data ?? [];
    });
    const events = await getCachedEvents(false);
    const hosts = await getCachedHosts();
    const venues = await getCachedVenues();
    const eventById = new Map(events.map((event) => [String(event.id), event]));
    const hostNameById = new Map(hosts.map((host) => [String(host.id), host.name]));
    const venueNameById = new Map(venues.map((venue) => [String(venue.id), venue.name]));
    const weekCutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const monthCutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const aggregates = new Map<string, {
      entityType: 'host' | 'venue';
      entityId: string;
      reviewCount: number;
      reviewsThisWeek: number;
      reviewsThisMonth: number;
      previews: typeof rows;
    }>();

    for (const row of rows) {
      const entityType = row.entity_type as 'host' | 'venue';
      const entityId = String(row.entity_id ?? '');
      if (!entityId) continue;
      // Media-only rows (no rating or comment) are not reviews.
      if (!(Number(row.rating) > 0) && !String(row.comment ?? '').trim()) continue;

      const key = `${entityType}:${entityId}`;
      const aggregate = aggregates.get(key) ?? {
        entityType,
        entityId,
        reviewCount: 0,
        reviewsThisWeek: 0,
        reviewsThisMonth: 0,
        previews: [],
      };
      aggregate.reviewCount += 1;
      const createdAt = Date.parse(String(row.created_at ?? ''));
      if (Number.isFinite(createdAt) && createdAt >= weekCutoff) aggregate.reviewsThisWeek += 1;
      if (Number.isFinite(createdAt) && createdAt >= monthCutoff) aggregate.reviewsThisMonth += 1;
      if (aggregate.previews.length < 2) aggregate.previews.push(row);
      aggregates.set(key, aggregate);
    }

    const previewUserIds = Array.from(new Set(
      Array.from(aggregates.values()).flatMap((aggregate) => aggregate.previews.map((row) => String(row.user_id)))
    ));
    const { data: profiles, error: profilesError } = previewUserIds.length > 0
      ? await supabase.from('profiles').select('id,username').in('id', previewUserIds)
      : { data: [], error: null };
    if (profilesError) throw profilesError;
    const usernameById = new Map((profiles ?? []).map((profile: any) => [String(profile.id), String(profile.username ?? 'Someone')]));

    return Array.from(aggregates.values())
      .map((aggregate) => {
        return {
          entityType: aggregate.entityType,
          entityId: aggregate.entityId,
          entityName: aggregate.entityType === 'host'
            ? hostNameById.get(aggregate.entityId) ?? 'DJ'
            : venueNameById.get(aggregate.entityId) ?? 'Venue',
          reviewCount: aggregate.reviewCount,
          reviewsThisWeek: aggregate.reviewsThisWeek,
          reviewsThisMonth: aggregate.reviewsThisMonth,
          previews: aggregate.previews.map((row) => ({
            id: String(row.id),
            eventId: String(row.event_id),
            eventName: eventById.get(String(row.event_id))?.title ?? 'Event',
            username: row.privacy_level === 'anonymous'
              ? 'Anonymous'
              : usernameById.get(String(row.user_id)) ?? 'Someone',
            createdAt: String(row.created_at),
            comment: String(row.comment ?? '').trim(),
            rating: row.rating == null ? null : Number(row.rating),
          })),
        };
      })
      .sort((first, second) => second.reviewCount - first.reviewCount)
      .slice(0, 6);
  } catch (error) {
    console.error('Error fetching review activity highlights from Supabase:', error);
    return [];
  }
}

/** Replies for a single review, threaded via parent_reply_id and grouped the same way review rows are (nested tree keyed by minute-batch of insertion). */
export async function getReviewReplies(reviewId: string): Promise<ReviewReply[]> {
  try {
    const supabase = await createServerClient();
    const { data, error } = await supabase
      .from('review_replies')
      .select('id, review_id, parent_reply_id, user_id, comment, created_at')
      .eq('review_id', Number(reviewId))
      .order('created_at', { ascending: true });

    if (error) throw error;

    const rows = data ?? [];
    const userIds = Array.from(new Set(rows.map((row: any) => row.user_id).filter(Boolean)));
    let usernameById = new Map<string, string>();
    if (userIds.length > 0) {
      const { data: profiles, error: profilesError } = await supabase
        .from('profiles')
        .select('id, username')
        .in('id', userIds);

      if (profilesError) throw profilesError;
      usernameById = new Map(
        (profiles ?? []).map((profile: any) => [String(profile.id), String(profile.username ?? 'Someone')])
      );
    }

    const byId = new Map<string, ReviewReply>();
    for (const row of rows) {
      byId.set(String(row.id), {
        id: String(row.id),
        reviewId: String(row.review_id),
        parentReplyId: row.parent_reply_id != null ? String(row.parent_reply_id) : null,
        userId: row.user_id,
        username: usernameById.get(String(row.user_id)) ?? 'Someone',
        comment: row.comment,
        createdAt: row.created_at,
        replies: [],
      });
    }

    // Nest each reply under its parent, mirroring how review rows are grouped into a tree.
    const roots: ReviewReply[] = [];
    for (const reply of byId.values()) {
      if (reply.parentReplyId && byId.has(reply.parentReplyId)) {
        byId.get(reply.parentReplyId)!.replies.push(reply);
      } else {
        roots.push(reply);
      }
    }

    return roots;
  } catch (error) {
    console.error('Error fetching review replies from Supabase:', error);
    return [];
  }
}

export async function getHostPreviousEventReviews(hostId: string, eventId: string | number): Promise<Map<string, Array<{ eventId: string; eventName: string; username: string; rating: number; averageRating: number; comment: string; createdAt: string }>>> {
  try {
    const supabase = await createServerClient();
    // Get all events hosted by this host
    const events = await getCachedEvents(false);
    const hostEventIds = events
      .filter((event) => event.hostIDs?.some((id) => id === hostId))
      .map((event) => Number(event.id));

    if (hostEventIds.length === 0) {
      return new Map();
    }

    // Fetch reviews for these events where entity_type='host' and entity_id=hostId
    const { data, error } = await supabase
      .from('Reviews')
      .select('event_id, user_id, privacy_level, rating, comment, created_at')
      .neq('privacy_level', 'private')
      .in('event_id', hostEventIds)
      .eq('entity_type', 'host')
      .eq('entity_id', Number(hostId))
      .neq('event_id', Number(eventId))
      .order('created_at', { ascending: false });

    if (error) throw error;

    const allEvents = await getCachedEvents(false);
    const eventMap = new Map(allEvents.map((event) => [String(event.id), event.title]));

    const userIds = Array.from(new Set((data ?? []).map((row: any) => row.user_id)));
    const users = await Promise.all(userIds.map((id) => getUserById(id)));
    const userMap = new Map(users.map((user) => [user?.id, user?.username]));

    const rows = (data ?? []).filter((row: any) => Number(row.rating) > 0 || String(row.comment ?? '').trim());
    const ratingTotalsByEventId = new Map<string, { total: number; count: number }>();

    for (const row of rows) {
      const reviewEventId = String(row.event_id);
      const rating = Number(row.rating) || 0;
      if (rating > 0) {
        const totals = ratingTotalsByEventId.get(reviewEventId) ?? { total: 0, count: 0 };
        totals.total += rating;
        totals.count += 1;
        ratingTotalsByEventId.set(reviewEventId, totals);
      }
    }

    const reviewsByEventId = new Map<string, Array<{ eventId: string; eventName: string; username: string; rating: number; averageRating: number; comment: string; createdAt: string }>>();
    
    for (const row of rows) {
      const eventId = String(row.event_id);
      if (!reviewsByEventId.has(eventId)) {
        reviewsByEventId.set(eventId, []);
      }
      
      const eventReviews = reviewsByEventId.get(eventId)!;
      eventReviews.push({
        eventId,
        eventName: eventMap.get(eventId) ?? 'Unknown Event',
        username: row.privacy_level === 'anonymous' ? 'Anonymous' : (userMap.get(row.user_id) ?? row.user_id),
        rating: row.rating || 0,
        averageRating: (ratingTotalsByEventId.get(eventId)?.total ?? 0) / (ratingTotalsByEventId.get(eventId)?.count ?? 1),
        comment: row.comment || '',
        createdAt: row.created_at,
      });
    }

    return reviewsByEventId;
  } catch (error) {
    console.error('Error fetching host previous event reviews from Supabase:', error);
    return new Map();
  }
}

export async function getVenuePreviousEventReviews(venueId: string | number, eventId: string | number): Promise<Map<string, Array<{ eventId: string; eventName: string; username: string; rating: number; averageRating: number; comment: string; createdAt: string }>>> {
  try {
    const supabase = await createServerClient();
    const normalizedVenueId = Number(venueId);

    if (!normalizedVenueId) {
      return new Map();
    }

    const events = await getCachedEvents(false);
    const venueEventIds = events
      .filter((event) => String(event.locationid) === String(normalizedVenueId))
      .map((event) => Number(event.id));

    if (venueEventIds.length === 0) {
      return new Map();
    }

    const { data, error } = await supabase
      .from('Reviews')
      .select('event_id, user_id, privacy_level, rating, comment, created_at')
      .neq('privacy_level', 'private')
      .in('event_id', venueEventIds)
      .eq('entity_type', 'venue')
      .eq('entity_id', normalizedVenueId)
      .neq('event_id', Number(eventId))
      .order('created_at', { ascending: false });

    if (error) throw error;

    const userIds = Array.from(new Set((data ?? []).map((row: any) => row.user_id)));
    const users = await Promise.all(userIds.map((id) => getUserById(id)));
    const userMap = new Map(users.map((user) => [user?.id, user?.username]));

    const rows = (data ?? []).filter((row: any) => Number(row.rating) > 0 || String(row.comment ?? '').trim());
    const ratingTotalsByEventId = new Map<string, { total: number; count: number }>();

    for (const row of rows) {
      const reviewEventId = String(row.event_id);
      const rating = Number(row.rating) || 0;
      if (rating > 0) {
        const totals = ratingTotalsByEventId.get(reviewEventId) ?? { total: 0, count: 0 };
        totals.total += rating;
        totals.count += 1;
        ratingTotalsByEventId.set(reviewEventId, totals);
      }
    }

    const reviewsByEventId = new Map<string, Array<{ eventId: string; eventName: string; username: string; rating: number; averageRating: number; comment: string; createdAt: string }>>();

    const allEvents = await getCachedEvents(false);
    const eventMap = new Map(allEvents.map((event) => [String(event.id), event.title]));
    
    for (const row of rows) {
      const eventId = String(row.event_id);
      if (!reviewsByEventId.has(eventId)) {
        reviewsByEventId.set(eventId, []);
      }
      
      const eventReviews = reviewsByEventId.get(eventId)!;
      eventReviews.push({
        eventId,
        eventName: eventMap.get(eventId) ?? 'Unknown Event',
        username: row.privacy_level === 'anonymous' ? 'Anonymous' : (userMap.get(row.user_id) ?? row.user_id),
        rating: row.rating || 0,
        averageRating: (ratingTotalsByEventId.get(eventId)?.total ?? 0) / (ratingTotalsByEventId.get(eventId)?.count ?? 1),
        comment: row.comment || '',
        createdAt: row.created_at,
      });
    }

    return reviewsByEventId;
  } catch (error) {
    console.error('Error fetching previous venue event reviews from Supabase:', error);
    return new Map();
  }
}

export async function createHost(data: {
  name: string;
  host_type: HostType;
  genres: string[];
}): Promise<any> {
  const supabase = createServiceClient();

  const { data: newHost, error } = await supabase
    .from('Hosts')
    .insert([
      {
        name: data.name,
        host_type: data.host_type,
        genres: data.genres,
      },
    ])
    .select('id,name,bio,image_url,host_type,genres')
    .single();

  if (error) {
    console.error('Error creating host:', error);
    throw new Error(`Failed to create host: ${error.message}`);
  }

  revalidateCatalogCache();
  return newHost;
}

export async function getHostMedia(hostId: string): Promise<any[]> {
  try {

    const supabase = await createServerClient();
    const { data, error } = await supabase
      .from('host_media')
      .select('id,host_id,type,link,embed_code')
      .eq('host_id', Number(hostId))
      .order('id', { ascending: false });

    if (error) {
      throw error;
    }
    return data ?? [];
  } catch (error) {
    console.error('Error fetching host media from Supabase:', error);
    return [];
  }
}

export async function getEventsFromSupabase(
  onlyUpcoming = true,
  venueId?: string | number,
  hostId?: string | number
): Promise<Event[]> {
  return getCachedEvents(onlyUpcoming, venueId, hostId);
}

export async function getVenues(): Promise<Venue[]> {
  return getCachedVenues();
}

export async function getHosts(): Promise<Host[]> {
  return getCachedHosts();
}

export async function getUsers(): Promise<any[]> {
  const supabase = await createServerClient();
  const { data, error } = await supabase.from('profiles').select('id,full_name,username,profile_picture,created_at');
  if (error) throw error;
  return data ?? [];
}

export async function checkUserFollow(userId: string, targetUserId: string): Promise<boolean> {
  const supabase = await createServerClient();
  const { data, error } = await supabase
    .from('UserFollowUsers')
    .select('*')
    .eq('user_id', userId)
    .eq('followed_id', targetUserId)
    .maybeSingle();

  if (error) throw error;

  return !!data;
}

export async function getUserById(userId: string): Promise<any | null> {
  const supabase = await createServerClient();

  const { data, error } = await supabase.from('profiles').select('id,full_name,username,profile_picture,created_at,bio,genres').eq('id', userId).single();
  if (error) {
    console.error(`Error fetching user with ID ${userId}:`, error);
    return null;
  }
  return data ?? null;
}

export async function userSaveEvent(eventId: string, userId: string, saveBool: boolean): Promise<string> {
  const supabase = await createServerClient();
  const numericEventId = Number(eventId);

  if (Number.isNaN(numericEventId)) {
    throw new Error('Invalid event id');
  }

  if (saveBool) {
    const { data: existingRow, error: existingError } = await supabase
      .from('SavedEvents')
      .select('id')
      .eq('user_id', userId)
      .eq('event_id', numericEventId)
      .maybeSingle();
    if (existingError) throw existingError;


    if (!existingRow) {
      const { error } = await supabase
        .from('SavedEvents')
        .insert({ user_id: userId, event_id: numericEventId });

      if (error) throw error;
    }
  } else {
    const { error } = await supabase
      .from('SavedEvents')
      .delete()
      .eq('user_id', userId)
      .eq('event_id', numericEventId);
    if (error) throw error;
  }

  return `${userId}-${eventId}`;
}

export async function userSaveVenue(venueId: string, userId: string, saveBool: boolean): Promise<string> {
  const supabase = await createServerClient();

  if (saveBool) {
    const { error } = await supabase
      .from('UserFollowedVenues')
      .insert({ user_id: userId, venue_id: venueId });
    if (error) throw error;
  } else {
    const { error } = await supabase
      .from('UserFollowedVenues')
      .delete()
      .eq('user_id', userId)
      .eq('venue_id', venueId);
    if (error) throw error;
  }

  return `${userId}-${venueId}`;
}

export async function userSaveHost(hostId: string, userId: string, saveBool: boolean): Promise<string> {
  const supabase = await createServerClient();


  if (saveBool) {
    const { error } = await supabase
      .from('UserFollowedHosts')
      .upsert({ host_id: hostId, user_id: userId }, {
        onConflict: 'user_id,host_id',
        ignoreDuplicates: true,
      });
    if (error) {
      console.error('Error saving user follow:', error);
      throw new Error('Failed to save user follow');
    }
  } else {
    const { error } = await supabase
      .from('UserFollowedHosts')
      .delete()
      .eq('user_id', userId)
      .eq('host_id', hostId);
    if (error) {
      console.error('Error unsaving user follow:', error);
      throw new Error('Failed to unsave user follow');
    }
  }
  return `${userId}-${hostId}`;
}

export async function getAllFollowedVenues(userId: string): Promise<Venue[]> {
  const supabase = await createServerClient();
  const { data, error } = await supabase.from('UserFollowedVenues').select('venue_id').eq('user_id', userId);
  if (error) throw error;
  const followedIds = new Set((data ?? []).map((row: any) => String(row.venue_id)));
  const venues = await getCachedVenues();
  return venues.filter((venue) => followedIds.has(String(venue.id)));
}

export async function getAllFollowedHosts(userId: string): Promise<Host[]> {
  const supabase = await createServerClient();
  const { data, error } = await supabase.from('UserFollowedHosts').select('host_id').eq('user_id', userId);

  if (error) throw error;

  const followedIds = new Set((data ?? []).map((row: any) => String(row.host_id)));
  const hosts = await getCachedHosts();
  return hosts.filter((host) => followedIds.has(String(host.id)));
}


export async function getAllFollowedUsers(userId: string): Promise<any[]> {
  const supabase = await createServerClient();
  const { data, error } = await supabase.from('UserFollowUsers').select('followed_id').eq('user_id', userId);

  if (error) throw error;

  const followedIds = new Set((data ?? []).map((row: any) => String(row.followed_id)));

  const users = await getUsers();
  return users.filter((user) => followedIds.has(String(user.id)));
}

export type NotificationType =
  | 'shared_item'
  | 'followed_user_rsvp'
  | 'followed_user_comment'
  | 'followed_dj_new_event'
  | 'followed_venue_new_event'
  | 'patch_notes'
  | 'new_user_missions';

export type UserNotification = {
  id: string;
  type: NotificationType;
  title: string;
  description: string;
  createdAt: string;
  href: string;
};

function toMillis(value: string | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function eventStartIso(event: Event): string {
  return `${event.startdate}T${event.starttime}`;
}

function normalizeNotificationEntityType(value: string | undefined): 'event' | 'host' | 'venue' | 'user' | 'unknown' {
  const normalized = String(value ?? '').trim().toLowerCase();
  if (normalized === 'event' || normalized === 'events') return 'event';
  if (normalized === 'host' || normalized === 'hosts') return 'host';
  if (normalized === 'venue' || normalized === 'venues') return 'venue';
  if (normalized === 'user' || normalized === 'users') return 'user';
  return 'unknown';
}

function getSharedItemHref(entityType: string, entityId: string): string {
  const normalized = normalizeNotificationEntityType(entityType);
  if (normalized === 'event') return `/events/${entityId}?showReviewModal=true`;
  if (normalized === 'host') return `/hosts/${entityId}`;
  if (normalized === 'venue') return `/venues/${entityId}`;
  if (normalized === 'user') return `/users/${entityId}`;
  return '/search';
}

export async function userSubmitReview(reviewData: any, userId: string, eventId: string): Promise<string> {
  const supabase = await createServerClient();
  const { data: parent, error: parentErr } = await supabase
    .from('Reviews')
    .insert({
      event_id: Number(eventId),
      user_id: userId,
      privacy_level: reviewData.privacyLevel ?? 'public',
      entity_type: reviewData.entityType ?? 'event',
      entity_id: reviewData.entityId ? Number(reviewData.entityId) : null,
      rating: reviewData.rating ? Number(reviewData.rating) : null,
      comment: reviewData.comment ?? '',
    })
    .select('id')
    .single();

  if (parentErr) throw parentErr;

  // Insert media paths if provided
  const mediaPaths: string[] = reviewData.mediaPaths ?? [];
  if (mediaPaths.length > 0) {
    const { error: mediaErr } = await supabase
      .from('ReviewMedia')
      .insert(
    
        mediaPaths.map((path) => ({
          review_id: parent.id,
          storage_path: path,
        }))
      );

    // The same upload can be linked from the event, venue and DJ rows; tolerate a unique constraint on storage_path.
    if (mediaErr && mediaErr.code !== '23505') throw mediaErr;
  }

  return 'success';
}

export async function updateEvent(
  eventId: string,
  updatedFields: Partial<Event> & {
    start?: string;
    end?: string;
    location?: string;
    newVenueName?: string;
    newVenueAddress?: string;
  }
): Promise<string | null> {
  const patch: any = {};
  const supabase = await createServerClient();
  const normalizeTime = (value: string) => (value.length === 5 ? `${value}:00` : value);

  const normalizeDateTimeInput = (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) return '';

    if (!trimmed.includes('T')) {
      return trimmed;
    }

    const [datePart = '', rawTimePart = ''] = trimmed.split('T');
    const timeNoMs = rawTimePart.split('.')[0] ?? '';
    const timePart = timeNoMs.split('+')[0]?.split('-')[0]?.replace('Z', '') ?? '';
    if (!datePart || !timePart) {
      return trimmed;
    }

    return `${datePart}T${normalizeTime(timePart)}`;
  };

  if (updatedFields.start && typeof updatedFields.start === 'string') {
    const normalizedStart = normalizeDateTimeInput(updatedFields.start);
    if (normalizedStart) {
      patch.start = normalizedStart;
    }
  }

  if (updatedFields.end && typeof updatedFields.end === 'string') {
    const normalizedEnd = normalizeDateTimeInput(updatedFields.end);
    if (normalizedEnd) {
      patch.end = normalizedEnd;
    }
  }

  if (!patch.start && updatedFields.startdate && updatedFields.starttime) {
    patch.start = `${updatedFields.startdate}T${normalizeTime(updatedFields.starttime)}`;
  }

  if (!patch.end && updatedFields.enddate && updatedFields.endtime) {
    patch.end = `${updatedFields.enddate}T${normalizeTime(updatedFields.endtime)}`;
  }

  if (updatedFields.title !== undefined) patch.title = updatedFields.title;
  if (updatedFields.locationid !== undefined) patch.location = Number(updatedFields.locationid);
  else if (updatedFields.location !== undefined) {
    const trimmedLocation = updatedFields.location.trim();
    if (trimmedLocation) {
      const numericLocation = Number(trimmedLocation);
      if (!Number.isNaN(numericLocation)) {
        patch.location = numericLocation;
      } else {
        const { data: existingVenue, error: venueLookupError } = await supabase
          .from('Venues')
          .select('id')
          .ilike('name', trimmedLocation)
          .limit(1)
          .maybeSingle();

        if (venueLookupError) {
          throw venueLookupError;
        }

        if (existingVenue) {
          patch.location = Number(existingVenue.id);
        } else {
          const { data: createdVenue, error: createVenueError } = await supabase
            .from('Venues')
            .insert({
              name: trimmedLocation,
              address: updatedFields.newVenueAddress?.trim() ?? '',
              type: 'Venue',
              bio: '',
              image_url: '',
              external_url: '',
            })
            .select('id')
            .single();

          if (createVenueError) {
            throw createVenueError;
          }

          patch.location = Number(createdVenue.id);
        }
      }
    }
  }
  if (updatedFields.description !== undefined) patch.description = updatedFields.description;
  if (updatedFields.price !== undefined) patch.price = updatedFields.price;
  if (updatedFields.imageurl !== undefined) patch.flyer_url = updatedFields.imageurl;
  if (updatedFields.externallink !== undefined) patch.external_url = updatedFields.externallink;

  const { error } = await supabase.from('Events').update(patch).eq('id', Number(eventId));
  if (error) {
    console.error('Error updating event:', error);
    return null;
  }

  console.log(`Event ${eventId} updated successfully. Invalidating cache.`);
  revalidateCatalogCache();
  return eventId;
}

export async function deleteEvent(eventId: string, requestingUserId?: string): Promise<boolean> {
  const numericEventId = Number(eventId);
  if (Number.isNaN(numericEventId)) {
    throw new Error('Invalid event id');
  }

  const supabase = await createServerClient();

  const existingEventResult = await supabase
    .from('Events')
    .select('id,google_cal_id,title')
    .eq('id', numericEventId)
    .limit(1);

  if (existingEventResult.error) {
    console.error('deleteEvent: failed to check existing event row', {
      eventId: numericEventId,
      message: existingEventResult.error.message,
      code: existingEventResult.error.code,
      details: existingEventResult.error.details,
      hint: existingEventResult.error.hint,
    });
    throw new Error(existingEventResult.error.message || 'Failed to verify event before delete');
  }

  const existingRows = existingEventResult.data ?? [];
  const { data: sessionUserData } = await supabase.auth.getUser();
  console.log('deleteEvent: pre-delete state', {
    eventId: numericEventId,
    requestingUserId,
    sessionUserId: sessionUserData?.user?.id ?? null,
    matchingRows: existingRows.length,
    row: existingRows[0] ?? null,
  });

  const deleteEventResult = await supabase
    .from('Events')
    .delete({ count: 'exact' })
    .eq('id', numericEventId)
    .select('id');
  if (deleteEventResult.error) {
    console.error('Error deleting event:', deleteEventResult.error);
    throw new Error(deleteEventResult.error.message || 'Failed to delete event');
  }

  const deleted = (deleteEventResult.count ?? 0) > 0 || (deleteEventResult.data || []).length > 0;
  console.log('deleteEvent: delete result', {
    eventId: numericEventId,
    count: deleteEventResult.count,
    returnedRows: deleteEventResult.data?.length ?? 0,
    status: deleteEventResult.status,
  });
  if (deleted) {
    revalidateCatalogCache();
  } else {
    console.warn('deleteEvent: no rows deleted', {
      eventId: numericEventId,
      preDeleteMatches: existingRows.length,
      hint: existingRows.length > 0
        ? 'Row existed before delete but delete affected 0 rows; verify policies/triggers'
        : 'No matching Events row found before delete; event_id may be stale',
    });
  }

  return deleted;
}

export interface SubmitEventInput {
  title: string;
  startdate: string;   // YYYY-MM-DD
  starttime: string;   // HH:MM:SS
  enddate: string;   // YYYY-MM-DD
  endtime: string;     // HH:MM:SS
  locationid?: string;
  newVenueName?: string;
  newVenueAddress?: string;
  description?: string;
  price?: number;
  imageurl?: string;
  externallink?: string;
  createdBy?: string;
  hostIds?: string[];
  recurrence?: RecurrenceOptions;
}

export async function submitEvent(input: SubmitEventInput): Promise<{ id: string } | { duplicate: true; id: string }> {
  const supabase = await createServerClient();
  let resolvedLocationId = input.locationid;

  const normalizeTime = (time: string) => (time.length === 5 ? `${time}:00` : time);
  const startTime = normalizeTime(input.starttime);
  const endTime = normalizeTime(input.endtime);

  const trimmedVenueName = input.newVenueName?.trim();
  const trimmedVenueAddress = input.newVenueAddress?.trim();

  if (trimmedVenueName || trimmedVenueAddress) {
    if (!trimmedVenueName || !trimmedVenueAddress) {
      throw new Error('Both new venue name and address are required');
    }

    const venueClient = createServiceClient();
    const { data: existingVenue, error: existingVenueError } = await venueClient
      .from('Venues')
      .select('id')
      .neq('status', 'rejected')
      .ilike('name', trimmedVenueName)
      .ilike('address', trimmedVenueAddress)
      .limit(1)
      .maybeSingle();

    if (existingVenueError) {
      console.error('Error checking for duplicate venue:', existingVenueError);
      throw new Error('Failed to check for duplicate venue');
    }

    if (existingVenue) {
      resolvedLocationId = String(existingVenue.id);
    } else {
      const { data: createdVenue, error: createVenueError } = await venueClient
        .from('Venues')
        .insert({
          name: trimmedVenueName,
          address: trimmedVenueAddress,
          type: 'Venue',
          bio: '',
          image_url: '',
          external_url: '',
        })
        .select('id')
        .single();

      if (createVenueError) {
        console.error('Error creating venue:', createVenueError);
        throw new Error('Failed to create venue');
      }

      resolvedLocationId = String(createdVenue.id);
    }
  }

  // Duplicate check: same title + same start date (case-insensitive)
  const { data: existing, error: checkError } = await supabase
    .from('Events')
    .select('id')
    .ilike('title', input.title.trim())
    .eq('start', input.startdate + 'T' + startTime)
    .limit(1)
    .maybeSingle();

  if (checkError) {
    console.error('Error checking for duplicate event:', checkError);
    throw new Error('Failed to check for duplicate events');
  }

  if (existing) {
    return { duplicate: true, id: String(existing.id) };
  }

  const normalizedHostIds = input.hostIds
    ? Array.from(
        new Set(
          input.hostIds
            .map((hostId) => Number(hostId))
            .filter((hostId) => !Number.isNaN(hostId))
        )
      )
    : [];

  if (input.recurrence) {
    const dtstart = `${input.startdate}T${startTime}`;
    const durationSeconds = Math.round(
      (Date.parse(`${input.enddate}T${endTime}Z`) - Date.parse(`${dtstart}Z`)) / 1000
    );

    const seriesRow: Record<string, unknown> = {
      title: input.title.trim(),
      rrule: buildSeriesRrule(input.startdate, input.recurrence),
      dtstart,
    };
    if (durationSeconds > 0) seriesRow.duration = `${durationSeconds} seconds`;
    if (resolvedLocationId !== undefined) seriesRow.location = Number(resolvedLocationId);
    if (input.description !== undefined) seriesRow.description = input.description;
    if (input.price !== undefined) seriesRow.price = input.price;
    if (input.imageurl !== undefined) seriesRow.flyer_url = input.imageurl;
    if (input.externallink !== undefined) seriesRow.external_url = input.externallink;
    if (normalizedHostIds.length > 0) seriesRow.host_id = normalizedHostIds[0];

    const seriesClient = getServiceRoleSupabaseClient() ?? supabase;
    const { data: series, error: seriesError } = await seriesClient
      .from('EventSeries')
      .insert(seriesRow)
      .select('id')
      .single();
    if (seriesError || !series) {
      console.error('Error inserting event series:', seriesError);
      throw new Error('Failed to create recurring event series');
    }

    const { failures } = await generateRecurringEvents({ seriesId: series.id });
    if (failures.length > 0) {
      console.error('Error generating recurring events:', failures);
      throw new Error('Failed to generate recurring events');
    }

    const { data, error } = await seriesClient
      .from('Events')
      .select('id')
      .eq('series_id', series.id)
      .order('start', { ascending: true });
    if (error) {
      console.error('Error loading generated recurring events:', error);
      throw new Error('Failed to load generated recurring events');
    }

    const createdIds = (data ?? []).map((row: any) => String(row.id));
    const firstEventId = createdIds[0] ?? '';

    // Attach pending_events for approval/tracking
    const pendingPayloads = createdIds.map((id) => ({
      event_id: Number(id),
      created_by: input.createdBy ?? null,
      exclude: false,
    }));

    if (pendingPayloads.length > 0) {
      const pendingInsertResult = await supabase.from('pending_events').insert(pendingPayloads);
      if (pendingInsertResult.error) {
        console.warn('Failed to insert pending events for recurring submit:', pendingInsertResult.error);
      }
    }

    revalidateCatalogCache();
    return { id: firstEventId };
  }

  const row: Record<string, unknown> = {
    title: input.title.trim(),
    start: input.startdate + 'T' + startTime,
    end: input.enddate + 'T' + endTime,
  };
  if (resolvedLocationId !== undefined) row.location = Number(resolvedLocationId);
  if (input.description !== undefined) row.description = input.description;
  if (input.price !== undefined) row.price = input.price;
  if (input.imageurl !== undefined) row.flyer_url = input.imageurl;
  if (input.externallink !== undefined) row.external_url = input.externallink;

  const { data, error } = await supabase.from('Events').insert(row).select('id').single();
  if (error) {
    console.error('Error inserting event:', error);
    throw new Error('Failed to insert event');
  }

  const newEventId = String(data.id);
  const pendingPayload = {
    event_id: Number(newEventId),
    created_by: input.createdBy ?? null,
    exclude: false,
  };

  const pendingInsertResult = await supabase.from('pending_events').insert(pendingPayload);
  if (pendingInsertResult.error) {
    console.warn('Failed to insert pending event for manual submit:', pendingInsertResult.error);
  }

  if (normalizedHostIds.length > 0) {
    const eventHostRows = normalizedHostIds.map((hostId) => ({
      event_id: Number(newEventId),
      host_id: hostId,
    }));
    const hostInsertResult = await supabase.from('event_hosts').insert(eventHostRows);
    if (hostInsertResult.error) {
      console.warn('Failed to insert event hosts for manual submit:', hostInsertResult.error);
    }
  }

  revalidateCatalogCache();
  return { id: newEventId };
}

export async function addHostsToEvent(eventId: string, hostIds: string[]): Promise<string[]> {
  const numericEventId = Number(eventId);
  if (Number.isNaN(numericEventId)) {
    throw new Error('Invalid event id');
  }

  const normalizedHostIds = Array.from(
    new Set(
      hostIds
        .map((hostId) => Number(hostId))
        .filter((hostId) => !Number.isNaN(hostId))
    )
  );

  if (normalizedHostIds.length === 0) {
    throw new Error('Invalid host ids');
  }

  const supabase = await createServerClient();
  const { data: currentRows, error: currentError } = await supabase
    .from('event_hosts')
    .select('host_id')
    .eq('event_id', numericEventId);

  if (currentError) {
    console.error('Error loading current event hosts:', currentError);
    throw currentError;
  }

  const existingHostIds = new Set(
    (currentRows ?? [])
      .map((row: { host_id: unknown }) => Number(row.host_id))
      .filter((hostId) => !Number.isNaN(hostId))
  );

  const hostIdsToInsert = normalizedHostIds.filter((hostId) => !existingHostIds.has(hostId));

  if (hostIdsToInsert.length > 0) {
    const { error: insertError } = await supabase.from('event_hosts').insert(
      hostIdsToInsert.map((hostId) => ({
        event_id: numericEventId,
        host_id: hostId,
      }))
    );

    if (insertError) {
      console.error('Error adding event hosts:', insertError);
      throw insertError;
    }
  }

  revalidateCatalogCache();
  return normalizedHostIds.map(String);
}

export async function setHostsForEvent(
  eventId: string,
  hostIds: string[]
): Promise<string[]> {
  const numericEventId = Number(eventId);
  if (Number.isNaN(numericEventId)) {
    throw new Error('Invalid event id');
  }

  const normalizedHostIds = Array.from(
    new Set(
      hostIds
        .map((hostId) => Number(hostId))
        .filter((hostId) => !Number.isNaN(hostId))
        .map((hostId) => String(hostId))
    )
  );

  const supabase = await createServerClient();
  const { data: currentRows, error: currentError } = await supabase
    .from('event_hosts')
    .select('host_id')
    .eq('event_id', numericEventId);

  if (currentError) {
    console.error('Error loading current event hosts:', currentError);
    throw currentError;
  }

  const currentHostIdsRaw = (currentRows ?? [])
    .map((row: { host_id: unknown }) => row.host_id)
    .filter((hostId) => hostId !== null && hostId !== undefined);
  const currentHostIds = currentHostIdsRaw.map((hostId) => String(hostId));

  const toAdd = normalizedHostIds.filter((hostId) => !currentHostIds.includes(hostId));
  const toRemoveRaw = currentHostIdsRaw.filter((hostId) => !normalizedHostIds.includes(String(hostId)));

  if (toAdd.length > 0) {
    const { error: addError } = await supabase.from('event_hosts').insert(
      toAdd.map((hostId) => ({
        event_id: numericEventId,
        host_id: Number(hostId),
      }))
    );

    if (addError) {
      console.error('Error adding event hosts:', addError);
      throw addError;
    }
  }

  if (toRemoveRaw.length > 0) {
    for (const hostId of toRemoveRaw) {
      const { data: removedRows, error: removeError } = await supabase
        .from('event_hosts')
        .delete()
        .eq('event_id', numericEventId)
        .eq('host_id', hostId)
        .select('host_id');

      if (removeError) {
        console.error('Error removing event host:', { numericEventId, hostId, removeError });
        throw removeError;
      }

      if (!removedRows || removedRows.length === 0) {
        console.warn('Host delete affected 0 rows; possible RLS or type mismatch', {
          eventId: numericEventId,
          hostId,
        });
      }
    }
  }

  revalidateCatalogCache();
  return normalizedHostIds;
}

export async function getUsernameFromId(userId: string | number): Promise<string | null> {
  try {
    const supabase = await createServerClient();
    const { data, error } = await supabase
      .from('profiles')
      .select('username')
      .eq('id', userId)
      .single();

    if (error) {
      console.error('Error fetching username:', error.message);
      return null;
    }

    const row = data as { username?: string } | null;
    return row?.username ?? null;
  } catch (error: unknown) {
    console.error('An unexpected error occurred:', error instanceof Error ? error.message : String(error));
    return null;
  }
}


export async function getPatchNoteFromId(id: string | number): Promise<any | null> {
  try {
    const supabase = await createServerClient();
    const { data, error } = await supabase
      .from('patch_notes')
      .select('description, created_at, href')
      .eq('id', id)
      .single();

    if (error) {
      console.error('Error fetching patch note:', error.message);
      return null;
    }

    const row = data as { description?: string; created_at?: string; href?: string } | null;
    return row;
  } catch (error: unknown) {
    console.error('An unexpected error occurred:', error instanceof Error ? error.message : String(error));
    return null;
  }
}

export async function getUniqueBoroughs(): Promise<string[]> {
  const venues = await getVenues();
  const boroughs = new Set<string>();

  venues.forEach((venue) => {
    const parts = venue.address.split(',');
    if (parts.length >= 2) {
      const borough = parts[1].trim();
      boroughs.add(borough);
    }
  });

  return Array.from(boroughs).sort();
}

export async function getHostById(hostId: string): Promise<Host | null> {
  const hosts = await getCachedHosts();
  return hosts.find((host) => host.id === hostId) ?? null;
}


export async function getVenueById(venueId: string) {
   const vennues = await getCachedVenues();
   return vennues.find((venue) => venue.id === venueId) ?? null;
}


export async function checkHostSaved(hostId: string, userId: string): Promise<boolean> {
  const supabase = await createServerClient();
  const { data, error } = await supabase
    .from('UserFollowedHosts')
    .select('id')
    .eq('user_id', userId)
    .eq('host_id', Number(hostId))
    .maybeSingle();

  if (error) {
    console.error('Error checking saved host:', error);
    throw error;
  }

  return !!data;
}


export async function checkVenueSaved(venueId: string, userId: string): Promise<boolean> {
  const supabase = await createServerClient();
  const { data, error } = await supabase
    .from('UserFollowedVenues')
    .select('id')
    .eq('user_id', userId)
    .eq('venue_id', Number(venueId))
    .maybeSingle();

  if (error) {
    console.error('Error checking saved venue:', error);
    return false;
  }

  return !!data;
}

export type NewUserMissionsStatus = {
  savedEvent: boolean;
  followedHost: boolean;
  wroteReview: boolean;
  followedVenue: boolean;
  followedUser: boolean;
  allComplete: boolean;
  userCreatedAt: string;
};

export async function checkNewUserMissions(userId: string): Promise<NewUserMissionsStatus> {
  const supabase = await createServerClient();

  const [savedEventRes, followedHostRes, reviewRes, profileRes, savedVenueRes, followedUserRes] = await Promise.all([
    supabase
      .from('SavedEvents')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId),
    supabase
      .from('UserFollowedHosts')
      .select('host_id', { count: 'exact', head: true })
      .eq('user_id', userId),
    supabase
      .from('Reviews')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId),
    supabase
      .from('profiles')
      .select('created_at')
      .eq('id', userId)
      .single(),
    supabase
      .from('UserFollowedVenues')
      .select('venue_id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .single(),
    supabase
      .from('UserFollowUsers')
      .select('user_id', { count: 'exact', head: true })
      .eq('user_id', userId),
  ]);
  

  const savedEvent = (savedEventRes.count ?? 0) > 0;
  const followedHost = (followedHostRes.count ?? 0) > 0;
  const wroteReview = (reviewRes.count ?? 0) > 0;
  const followedVenue = (savedVenueRes.count ?? 0) > 0;
  const followedUser = (followedUserRes.count ?? 0) > 0;
  const allComplete = savedEvent && followedHost && wroteReview && followedVenue && followedUser;
  const userCreatedAt = (profileRes.data as any)?.created_at ?? new Date().toISOString();

  return { savedEvent, followedHost, wroteReview, followedVenue, followedUser, allComplete, userCreatedAt };
}
