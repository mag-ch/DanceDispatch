import { getHostMedia } from '@/lib/utils_supabase_server';
import { requireAuth } from '@/lib/auth-helpers';
import { EditSubmissionError, editErrorResponse, getHostMediaForEdit, submitEditRequest } from '@/lib/edit-request-submission';

type Context = { params: Promise<{ hostId: string }> };

export async function GET(_request: Request, { params }: Context) {
    try {
        const { hostId } = await params;
        return Response.json(await getHostMedia(hostId));
    } catch (error) {
        console.error('Failed to fetch host media', error);
        return Response.json({ error: 'Failed to fetch media' }, { status: 500 });
    }
}

export async function POST(request: Request, { params }: Context) {
    try {
        const user = await requireAuth();
        const { hostId } = await params;
        const body = await request.json() as { type?: unknown; link?: unknown; embed_code?: unknown };
        const type = typeof body.type === 'string' ? body.type.trim().toLowerCase() : '';
        const link = typeof body.link === 'string' ? body.link.trim() : '';
        const embedCode = typeof body.embed_code === 'string' ? body.embed_code.trim() : '';
        if (!type || (!link && !embedCode)) throw new EditSubmissionError('Media type and a link or embed code are required');
        const current = await getHostMediaForEdit(hostId);
        const proposed = [...current, { id: null, type, link: link || null, embed_code: embedCode || null }];
        const result = await submitEditRequest('host', hostId, user.id, { _host_media: proposed }, { _host_media: current });
        return Response.json(result, { status: result.changed ? 202 : 200 });
    } catch (error) {
        return editErrorResponse(error);
    }
}

export async function DELETE(request: Request, { params }: Context) {
    try {
        const user = await requireAuth();
        const { hostId } = await params;
        const rawId = new URL(request.url).searchParams.get('mediaId');
        if (!rawId || !/^[1-9]\d*$/.test(rawId) || !Number.isSafeInteger(Number(rawId))) throw new EditSubmissionError('Invalid media ID');
        const current = await getHostMediaForEdit(hostId);
        const proposed = current.filter((item) => item.id !== Number(rawId));
        if (proposed.length === current.length) throw new EditSubmissionError('Media not found', 404);
        const result = await submitEditRequest('host', hostId, user.id, { _host_media: proposed }, { _host_media: current });
        return Response.json(result, { status: result.changed ? 202 : 200 });
    } catch (error) {
        return editErrorResponse(error);
    }
}

export async function PATCH(request: Request, { params }: Context) {
    try {
        const user = await requireAuth();
        const { hostId } = await params;
        const body = await request.json() as { mediaId?: unknown; link?: unknown; embed_code?: unknown };
        if (!Number.isSafeInteger(body.mediaId) || typeof body.link !== 'string' || typeof body.embed_code !== 'string') {
            throw new EditSubmissionError('Invalid media edit');
        }
        const link = body.link.trim();
        const embedCode = body.embed_code.trim();
        if (!link && !embedCode) throw new EditSubmissionError('Either link or embed code is required');
        const current = await getHostMediaForEdit(hostId);
        if (!current.some((item) => item.id === body.mediaId)) throw new EditSubmissionError('Media not found', 404);
        const proposed = current.map((item) => item.id === body.mediaId ? { ...item, link: link || null, embed_code: embedCode || null } : item);
        const result = await submitEditRequest('host', hostId, user.id, { _host_media: proposed }, { _host_media: current });
        return Response.json(result, { status: result.changed ? 202 : 200 });
    } catch (error) {
        return editErrorResponse(error);
    }
}
