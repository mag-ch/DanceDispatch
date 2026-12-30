import { NextResponse } from 'next/server';

import { syncGoogleCalendarEventsToSupabase } from '@/lib/google-calendar';
import { revalidateCatalogCache } from '@/lib/utils_supabase_server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return new NextResponse('Unauthorized', { status: 401 });
  }

  try {
    const summary = await syncGoogleCalendarEventsToSupabase();
    revalidateCatalogCache();
    return NextResponse.json({ ok: true, summary });
  } catch (error) {
    console.error('Error syncing Google Calendar from hourly cron:', error);
    return NextResponse.json({ error: 'Failed to sync Google Calendar' }, { status: 500 });
  }
}
