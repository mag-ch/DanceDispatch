import { NextResponse } from 'next/server';
import { requireApprovalAdmin } from '@/lib/approval-admin';
import { createServiceClient } from '@/lib/supabase/service';
import { revalidateCatalogCache } from '@/lib/utils_supabase_server';

export async function GET() {
  try {
    await requireApprovalAdmin();
    const supabase = createServiceClient();
    const [hosts, venues] = await Promise.all([
      supabase.from('Hosts').select('id,name,host_type,genres').eq('status', 'pending').order('created_at'),
      supabase.from('Venues').select('id,name,address').eq('status', 'pending').order('created_at'),
    ]);
    if (hosts.error) throw new Error(hosts.error.message);
    if (venues.error) throw new Error(venues.error.message);
    return NextResponse.json({ hosts: hosts.data, venues: venues.data });
  } catch (error) {
    console.error('Failed to load pending hosts and venues', error);
    const message = error instanceof Error ? error.message : 'Failed to load pending hosts and venues';
    return NextResponse.json({ error: message }, { status: message.toLowerCase().includes('unauthorized') ? 401 : 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const reviewer = await requireApprovalAdmin();
    const body = await request.json() as { kind?: unknown; id?: unknown; approve?: unknown };
    if ((body.kind !== 'host' && body.kind !== 'venue') ||
        typeof body.id !== 'string' || !/^[1-9]\d*$/.test(body.id) ||
        typeof body.approve !== 'boolean') {
      return NextResponse.json({ error: 'Invalid review decision' }, { status: 400 });
    }

    const { data, error } = await createServiceClient().rpc('review_pending_entity', {
      p_kind: body.kind,
      p_id: body.id,
      p_reviewer_id: reviewer.id,
      p_approve: body.approve,
    });
    if (error) throw new Error(error.message);
    if (!data) return NextResponse.json({ error: 'Item not found or already reviewed' }, { status: 409 });
    revalidateCatalogCache();
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Failed to review host or venue', error);
    const message = error instanceof Error ? error.message : 'Failed to review host or venue';
    return NextResponse.json({ error: message }, { status: message.toLowerCase().includes('unauthorized') ? 401 : 500 });
  }
}
