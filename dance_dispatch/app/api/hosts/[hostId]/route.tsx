import { getHostById } from '@/lib/utils_supabase_server';
import { requireAuth } from '@/lib/auth-helpers';
import { EditSubmissionError, editErrorResponse, getHostMediaForEdit, submitEditRequest } from '@/lib/edit-request-submission';
import { NextResponse } from 'next/server';
import { normalizeHostType } from '@/lib/host-types';

export async function GET(
    request: Request,
    { params }: { params: Promise<{ hostId: string }> }
) {
    try {
        const { hostId } = await params;
        const host = await getHostById(hostId);
        if (!host) {
            return new Response(JSON.stringify({ error: 'Host not found' }), {
                status: 404,
                headers: { 'Content-Type': 'application/json' },
            });
        }
        
        return new Response(JSON.stringify(host), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
        });
    } catch (error) {
        return new Response(JSON.stringify({ error: 'Failed to fetch host' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
        });
    }
}

    export async function PATCH(
        request: Request,
        { params }: { params: Promise<{ hostId: string }> }
    ) {
        try {
            const user = await requireAuth();
            const { hostId } = await params;
            const body = await request.json() as Record<string, unknown>;
            const { name, bio, host_type, genres, photoUrl, mediaEdit } = body;

            const updates: Record<string, unknown> = {};
            if (typeof name === 'string') updates.name = name.trim();
            if (typeof bio === 'string') updates.bio = bio.trim();
            if (host_type !== undefined) {
                const normalizedHostType = normalizeHostType(host_type);
                if (!normalizedHostType) {
                    return NextResponse.json({ error: 'Invalid host type' }, { status: 400 });
                }
                updates.host_type = normalizedHostType;
            }
            if (genres !== undefined) {
                if (!Array.isArray(genres) || !genres.every((genre) => typeof genre === 'string')) {
                    throw new EditSubmissionError('Invalid genres');
                }
                updates.genres = genres.map((genre: string) => genre.trim()).filter(Boolean);
            }
            if (typeof photoUrl === 'string') updates.image_url = photoUrl.trim();

            let expectedRelated: Record<string, unknown> | undefined;
            if (mediaEdit !== undefined) {
                if (!mediaEdit || typeof mediaEdit !== 'object' || Array.isArray(mediaEdit)) throw new EditSubmissionError('Invalid media edit');
                const edit = mediaEdit as Record<string, unknown>;
                if (!Number.isSafeInteger(edit.mediaId) || typeof edit.link !== 'string' || typeof edit.embed_code !== 'string' ||
                    (!edit.link.trim() && !edit.embed_code.trim())) throw new EditSubmissionError('Invalid media edit');
                const current = await getHostMediaForEdit(hostId);
                if (!current.some((item) => item.id === edit.mediaId)) throw new EditSubmissionError('Media not found', 404);
                expectedRelated = { _host_media: current };
                updates._host_media = current.map((item) => item.id === edit.mediaId
                    ? { ...item, link: (edit.link as string).trim() || null, embed_code: (edit.embed_code as string).trim() || null }
                    : item);
            }
            if (Object.keys(updates).length === 0) throw new EditSubmissionError('No valid fields to update');
            const result = await submitEditRequest('host', hostId, user.id, updates, expectedRelated);
            return NextResponse.json(result, { status: result.changed ? 202 : 200 });
        } catch (error) {
            return editErrorResponse(error);
        }
    }