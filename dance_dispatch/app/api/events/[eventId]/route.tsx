import { requireAdmin } from '@/lib/admin';
import { requireAuth } from '@/lib/auth-helpers';
import { EditSubmissionError, editErrorResponse, submitEditRequest, validEditId } from '@/lib/edit-request-submission';
import { createServiceClient } from '@/lib/supabase/service';
import { deleteEvent, getEventById } from '@/lib/utils_supabase_server';

export async function GET(
    request: Request,
    { params }: { params: Promise<{ eventId: string }> }
) {
    try {
        const { eventId } = await params;
        const event = await getEventById(eventId);
        
        if (!event) {
            return new Response(JSON.stringify({ error: 'Event not found' }), {
                status: 404,
                headers: { 'Content-Type': 'application/json' },
            });
        }
        
        return new Response(JSON.stringify(event), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
        });
    } catch (error) {
        return new Response(JSON.stringify({ error: 'Failed to fetch event' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
        });
    }
}

export async function PATCH(
    request: Request,
    { params }: { params: Promise<{ eventId: string }> }
) {
    try {
        const user = await requireAuth();
        const { eventId } = await params;
        if (!validEditId(eventId)) throw new EditSubmissionError('Invalid event ID');
        const body = await request.json() as Record<string, unknown>;
        const changes: Record<string, unknown> = {};
        let newVenue: string | undefined;
        const fields: Record<string, string> = {
            title: 'title', start: 'start', end: 'end', description: 'description',
            imageurl: 'flyer_url', externallink: 'external_url',
        };
        for (const [input, column] of Object.entries(fields)) {
            if (body[input] !== undefined) {
                if (typeof body[input] !== 'string') throw new EditSubmissionError(`Invalid ${input}`);
                changes[column] = (body[input] as string).trim();
            }
        }
        if (body.price !== undefined) {
            if (body.price !== null && (typeof body.price !== 'number' || !Number.isFinite(body.price) || body.price < 0)) {
                throw new EditSubmissionError('Invalid price');
            }
            changes.price = body.price;
        }
        if (body.locationid !== undefined || body.location !== undefined) {
            const raw = body.locationid ?? body.location;
            if (typeof raw !== 'string') throw new EditSubmissionError('Invalid venue');
            const location = raw.trim();
            if (!location) {
                changes.location = null;
            } else if (validEditId(location)) {
                changes.location = Number(location);
            } else {
                newVenue = location;
            }
        }
        if (body.hostIds !== undefined || body.hostIdsToAdd !== undefined) {
            const input = body.hostIds ?? body.hostIdsToAdd;
            if (!Array.isArray(input) || !input.every((id) => validEditId(id))) throw new EditSubmissionError('Invalid host IDs');
            let ids = input.map(Number);
            if (body.hostIdsToAdd !== undefined) {
                const supabase = createServiceClient();
                const { data, error } = await supabase.from('event_hosts').select('host_id').eq('event_id', eventId);
                if (error) throw new Error(error.message);
                ids = [...ids, ...(data ?? []).map((row) => Number(row.host_id))];
                const { data: event, error: eventError } = await supabase.from('Events')
                    .select('series_id,host_override').eq('id', eventId).maybeSingle();
                if (eventError) throw new Error(eventError.message);
                if (event?.series_id && !event.host_override) {
                    const { data: series, error: seriesError } = await supabase.from('EventSeries')
                        .select('host_id').eq('id', event.series_id).maybeSingle();
                    if (seriesError) throw new Error(seriesError.message);
                    if (series?.host_id != null) ids.push(Number(series.host_id));
                }
            }
            changes._event_hosts = [...new Set(ids)];
        }
        if (!Object.keys(changes).length && !newVenue) throw new EditSubmissionError('No valid fields to update');
        const result = await submitEditRequest('event', eventId, user.id, changes, undefined, newVenue);
        return Response.json(result, { status: result.changed ? 202 : 200 });
    } catch (error) {
        return editErrorResponse(error);
    }
}

export async function DELETE(
    request: Request,
    { params }: { params: Promise<{ eventId: string }> }
) {
    try {
        const user = await requireAdmin();
        const { eventId } = await params;
        console.log('[DELETE /api/events] request', { eventId, userId: user.id });
        const deleted = await deleteEvent(eventId, user.id);
        console.log('[DELETE /api/events] result', { eventId, deleted });

        if (!deleted) {
            return new Response(JSON.stringify({ error: 'Event not found' }), {
                status: 404,
                headers: { 'Content-Type': 'application/json' },
            });
        }

        return new Response(JSON.stringify({ ok: true, eventId }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
        });
    } catch (error) {
        console.error('[DELETE /api/events] failed', error);
        const message = error instanceof Error ? error.message : 'Failed to delete event';
        const normalizedMessage = message.toLowerCase();
        const status = normalizedMessage.includes('unauthorized')
            ? 401
            : normalizedMessage.includes('invalid')
                ? 400
                : 500;

        return new Response(JSON.stringify({ error: message }), {
            status,
            headers: { 'Content-Type': 'application/json' },
        });
    }
}
