import { redirect } from 'next/navigation';
import { requireAuth } from '@/lib/auth-helpers';
import { PUSH_TEST_USER_ID } from '@/lib/push-notification-constants';
import { getEvents } from '@/lib/utils_supabase_server';
import EventBannersClient from './EventBannersClient';

export default async function EventBannersPage() {
  const user = await requireAuth();
  if (user.id !== PUSH_TEST_USER_ID) redirect('/');

  const events = await getEvents(false);

  return (
    <EventBannersClient
      events={events.map(({ id, title, startdate, location, banner, bannerNote }) => ({
        id,
        title,
        startdate,
        location: location ?? '',
        banner: banner ?? null,
        note: bannerNote ?? '',
      }))}
    />
  );
}
