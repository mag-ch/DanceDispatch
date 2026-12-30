import { NextResponse } from 'next/server';
import { requireApprovalAdmin } from '@/lib/approval-admin';
import { createServiceClient } from '@/lib/supabase/service';
import { revalidateCatalogCache } from '@/lib/utils_supabase_server';

export async function GET() {
  try {
    await requireApprovalAdmin();
    const { data, error } = await createServiceClient()
      .from('edit_requests')
      .select('id,event_id,host_id,venue_id,submitted_by,submitted_at,edit_request_items(id,table_name,operation,record_id,changes,previous)')
      .eq('status', 'pending')
      .order('submitted_at');
    if (error) throw new Error(error.message);
    return NextResponse.json({ items: data });
  } catch (error) {
    console.error('Failed to load edit requests', error);
    const message = error instanceof Error ? error.message : 'Failed to load edit requests';
    return NextResponse.json({ error: message }, { status: message.toLowerCase().includes('unauthorized') ? 401 : 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const reviewer = await requireApprovalAdmin();
    const body = await request.json() as { id?: unknown; approve?: unknown; expectedCurrent?: unknown };
    if (typeof body.id !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.id) ||
        typeof body.approve !== 'boolean' ||
        (body.expectedCurrent !== undefined && (body.expectedCurrent === null ||
          typeof body.expectedCurrent !== 'object' || Array.isArray(body.expectedCurrent)))) {
      return NextResponse.json({ error: 'Invalid review decision' }, { status: 400 });
    }

    const supabase = createServiceClient();
    if (body.approve) {
      const { data, error } = await supabase.rpc('approve_edit_request', {
        p_request_id: body.id,
        p_reviewer_id: reviewer.id,
        p_expected_current: body.expectedCurrent ?? null,
      });
      if (error) return NextResponse.json({ error: error.message }, { status: error.code === 'P0001' ? 409 : 500 });
      if (data?.conflict) return NextResponse.json(data, { status: 409 });
      if (!data?.approved) throw new Error('Approval did not complete');
      revalidateCatalogCache();
    } else {
      const { data, error } = await supabase.from('edit_requests')
        .update({ status: 'rejected', reviewed_by: reviewer.id, reviewed_at: new Date().toISOString() })
        .eq('id', body.id).eq('status', 'pending').select('id').maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return NextResponse.json({ error: 'Request not found or already reviewed' }, { status: 409 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Failed to review edit request', error);
    const message = error instanceof Error ? error.message : 'Failed to review edit request';
    return NextResponse.json({ error: message }, { status: message.toLowerCase().includes('unauthorized') ? 401 : 500 });
  }
}
