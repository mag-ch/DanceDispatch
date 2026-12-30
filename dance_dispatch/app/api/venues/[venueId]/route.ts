import { getVenues } from '@/lib/utils_supabase_server';
import { requireAuth } from '@/lib/auth-helpers';
import { EditSubmissionError, editErrorResponse, getVenueAttributesForEdit, submitEditRequest, type VenueAttributeEdit } from '@/lib/edit-request-submission';

type Context = { params: Promise<{ venueId: string }> };

export async function GET(_request: Request, { params }: Context) {
    try {
        const { venueId } = await params;
        const venue = (await getVenues()).find((item) => item.id === venueId);
        return venue ? Response.json(venue) : Response.json({ error: 'Venue not found' }, { status: 404 });
    } catch (error) {
        console.error('Failed to fetch venue', error);
        return Response.json({ error: 'Failed to fetch venue' }, { status: 500 });
    }
}

export async function PATCH(request: Request, { params }: Context) {
    try {
        const user = await requireAuth();
        const { venueId } = await params;
        const body = await request.json() as Record<string, unknown>;
        const updates: Record<string, unknown> = {};
        const fields: Record<string, string> = {
            name: 'name', bio: 'bio', address: 'address', type: 'type',
            website: 'external_url', photoUrl: 'image_url',
        };
        for (const [input, column] of Object.entries(fields)) {
            if (body[input] !== undefined) {
                if (typeof body[input] !== 'string') throw new EditSubmissionError(`Invalid ${input}`);
                updates[column] = (body[input] as string).trim();
            }
        }

        const freeform = body.freeformAttributes ?? [];
        const ratings = body.starAttributes ?? [];
        const deleted = body.deletedAttributeIds ?? [];
        if (!Array.isArray(freeform) || !Array.isArray(ratings) || !Array.isArray(deleted)) {
            throw new EditSubmissionError('Invalid venue attributes');
        }
        let expectedRelated: Record<string, unknown> | undefined;
        if (freeform.length || ratings.length || deleted.length) {
            const current = await getVenueAttributesForEdit(venueId);
            let proposed: VenueAttributeEdit[] = current.map((item) => ({ ...item }));
            for (const [items, dataType] of [[freeform, 'unique'], [ratings, 'rating']] as const) {
                for (const raw of items) {
                    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new EditSubmissionError('Invalid venue attribute');
                    const item = raw as { id?: unknown; attribute?: unknown; value?: unknown };
                    const attribute = typeof item.attribute === 'string' ? item.attribute.trim() : '';
                    const value = typeof item.value === 'string' || typeof item.value === 'number' ? String(item.value).trim() : '';
                    if (!attribute || !value || (dataType === 'rating' && !/^[1-5]$/.test(value))) {
                        throw new EditSubmissionError('Invalid venue attribute');
                    }
                    let index = -1;
                    if (item.id !== undefined) {
                        if (!Number.isSafeInteger(item.id)) throw new EditSubmissionError('Invalid venue attribute ID');
                        index = proposed.findIndex((entry) => entry.id === item.id && entry.data_type === dataType);
                        if (index < 0) throw new EditSubmissionError('Venue attribute not found', 404);
                    } else {
                        index = proposed.findIndex((entry) => entry.data_type === dataType && entry.attribute.toLowerCase() === attribute.toLowerCase());
                    }
                    const updated: VenueAttributeEdit = { id: index < 0 ? null : proposed[index].id, attribute, value, data_type: dataType };
                    if (index < 0) proposed.push(updated);
                    else proposed[index] = updated;
                }
            }
            for (const id of deleted) {
                if (!Number.isSafeInteger(id) || !current.some((item) => item.id === id)) throw new EditSubmissionError('Invalid venue attribute ID');
            }
            proposed = proposed.filter((item) => item.id === null || !deleted.includes(item.id));
            expectedRelated = { _venue_attributes: current };
            updates._venue_attributes = proposed;
        }
        if (!Object.keys(updates).length) throw new EditSubmissionError('No valid fields to update');
        const result = await submitEditRequest('venue', venueId, user.id, updates, expectedRelated);
        return Response.json(result, { status: result.changed ? 202 : 200 });
    } catch (error) {
        return editErrorResponse(error);
    }
}
