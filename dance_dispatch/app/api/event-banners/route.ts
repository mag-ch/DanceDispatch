import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { requireAuth } from '@/lib/auth-helpers';
import { isEventBannerType, MAX_BANNER_NOTE_LENGTH } from '@/lib/event-banners';
import { PUSH_TEST_USER_ID } from '@/lib/push-notification-constants';
import { revalidateCatalogCache } from '@/lib/utils_supabase_server';

export async function POST(request: Request) {
  try {
    const user = await requireAuth();
    if (user.id !== PUSH_TEST_USER_ID) {
      return NextResponse.json({ error: 'Only the configured owner can manage banners.' }, { status: 403 });
    }

    const body = await request.json().catch(() => null);
    const eventId = Number(body?.eventId);
    const banner = body?.banner ?? null;
    const rawNote = typeof body?.note === 'string' ? body.note.trim() : '';
    if (!Number.isInteger(eventId) || (banner !== null && !isEventBannerType(banner)) || rawNote.length > MAX_BANNER_NOTE_LENGTH) {
      return NextResponse.json({ error: 'Invalid event, banner type or note.' }, { status: 400 });
    }
    const note = banner && rawNote ? rawNote : null;

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    if (!url || !serviceRoleKey) {
      return NextResponse.json({ error: 'Server is missing Supabase service credentials.' }, { status: 500 });
    }

    const supabase = createClient(url, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error } = await supabase.from('Events').update({ banner_type: banner, banner_note: note }).eq('id', eventId);
    if (error) {
      return NextResponse.json({ error: error.message || 'Failed to update banner.' }, { status: 500 });
    }

    revalidateCatalogCache();
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to update banner.' },
      { status: 500 }
    );
  }
}
