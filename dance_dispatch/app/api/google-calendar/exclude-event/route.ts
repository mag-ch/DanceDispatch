import { NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/admin';
import { awardPoints } from '@/lib/points';
import { sendPushToUser } from '@/lib/push-notifications';
import { revalidateCatalogCache } from '@/lib/utils_supabase_server';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';

function getSupabaseClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!url || !key) {
    throw new Error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  }

  return createSupabaseClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function POST(request: Request) {
  try {
    await requireAdmin();

    const body = (await request.json()) as { eventId?: string };
    const eventId = String(body?.eventId || '').trim();

    if (!eventId) {
      return NextResponse.json({ error: 'eventId is required' }, { status: 400 });
    }

    const supabase = getSupabaseClient();

    // Upsert a pending_events row with exclude=true so future syncs skip this event.
    const { error } = await supabase.from('pending_events').upsert(
      {
        event_id: eventId,
        exclude: true,
      },
      {
        onConflict: 'event_id',
        ignoreDuplicates: false,
      }
    );

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    revalidateCatalogCache();

    const { data: pendingRow } = await supabase
      .from('pending_events')
      .select('created_by')
      .eq('event_id', eventId)
      .maybeSingle();
    const submitterId = pendingRow?.created_by as string | null | undefined;

    if (submitterId) {
      const awardError = await awardPoints(submitterId, 'submit_event', eventId, supabase);
      if (awardError) console.error('Failed to award points for approved event:', awardError);

      const { data: eventRow } = await supabase
        .from('Events')
        .select('title')
        .eq('id', eventId)
        .maybeSingle();
      const title = (eventRow?.title as string | undefined) || 'Your event';

      await sendPushToUser(submitterId, {
        title: 'Your event was approved!',
        body: `${title} is now live. Tap to view it.`,
        href: `/events/${eventId}`,
        tag: `event-approved-${eventId}`,
      }).catch((pushError) => {
        console.error('Failed to send event approval push:', pushError);
      });
    }

    // Invite-code usage tracking is temporarily disabled.
    // if (createdBy && (await isAdmin(createdBy))) {
    //   await supabase.rpc('increment_admin_invite_code_usage', { p_owner_user_id: createdBy });
    // }

    return NextResponse.json({ ok: true, eventId }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to exclude event';
    const status = message.toLowerCase().includes('unauthorized') ? 401 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}

export async function DELETE(request: Request) {
  try {
    await requireAdmin();

    const body = (await request.json()) as { eventId?: string };
    const eventId = String(body?.eventId || '').trim();

    if (!eventId) {
      return NextResponse.json({ error: 'eventId is required' }, { status: 400 });
    }

    const supabase = getSupabaseClient();

    // Remove exclusion by setting exclude=false so next sync can import it.
    const { error } = await supabase
      .from('pending_events')
      .update({ exclude: false })
      .eq('event_id', eventId);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    revalidateCatalogCache();
    return NextResponse.json({ ok: true, eventId }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to remove exclusion';
    const status = message.toLowerCase().includes('unauthorized') ? 401 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
