import { requireAuth } from '@/lib/auth-helpers';
import { validEditId } from '@/lib/edit-request-submission';
import { createServiceClient } from '@/lib/supabase/service';

export async function GET(request: Request) {
  try {
    const user = await requireAuth();
    const params = new URL(request.url).searchParams;
    const kind = params.get('kind');
    const id = params.get('id');
    if ((kind !== 'host' && kind !== 'venue') || !validEditId(id)) {
      return Response.json({ error: 'Invalid edit target' }, { status: 400 });
    }

    const { data, error } = await createServiceClient()
      .from('edit_requests')
      .select('submitted_at')
      .eq('submitted_by', user.id)
      .eq('status', 'pending')
      .eq(kind === 'host' ? 'host_id' : 'venue_id', id)
      .order('submitted_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return Response.json({ submittedAt: data?.submitted_at ?? null }, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    console.error('Failed to load pending edit', error);
    const message = error instanceof Error ? error.message : 'Failed to load pending edit';
    return Response.json({ error: message }, { status: message.toLowerCase().includes('unauthorized') ? 401 : 500 });
  }
}
