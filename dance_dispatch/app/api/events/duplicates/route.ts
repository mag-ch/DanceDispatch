import { findPossibleDuplicates } from '@/lib/duplicate-events';
import { getCachedEvents, getCachedVenues } from '@/lib/utils_supabase_server';

export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const title = searchParams.get('title')?.trim();
    const startdate = searchParams.get('startdate');
    const starttime = searchParams.get('starttime');

    if (!title || !startdate || !starttime) {
        return Response.json({ error: 'title, startdate, and starttime are required' }, { status: 400 });
    }

    try {
        // getCachedEvents leaves out events that are still awaiting approval.
        const [events, venues] = await Promise.all([getCachedEvents(false), getCachedVenues()]);
        return Response.json(findPossibleDuplicates(events, {
            title,
            startdate,
            starttime,
            locationid: searchParams.get('locationid') ?? undefined,
            venueName: searchParams.get('venueName') ?? undefined,
            venueAddress: searchParams.get('venueAddress') ?? undefined,
        }, venues));
    } catch (error) {
        console.error('Error in GET /api/events/duplicates:', error);
        return Response.json({ error: 'Failed to check for duplicate events' }, { status: 500 });
    }
}
