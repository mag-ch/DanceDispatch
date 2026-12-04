import { getCachedEvents } from '@/lib/utils_supabase_server';
import { getCurrentUser } from '@/lib/auth-helpers';
import { getAllEventComparisons, getAllSkippedEventComparisons } from '@/lib/event-comparisons-server';
import { getSavedEventsForUserServer } from '@/lib/server_utils';
import type { Event } from '@/lib/utils';
import { EventRankingModal, ModalComparison, ModalEvent } from './EventRankingModal';

const LOOKBACK_DAYS = 8;

function getDateString(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() - offsetDays);
  return d.toISOString().split('T')[0];
}

function toModalEvent(event: Event): ModalEvent {
  return {
    id: String(event.id),
    title: event.title,
    subtitle: event.location || 'Unknown Venue',
    imageUrl: event.imageurl || undefined,
    date: event.startdate,
  };
}

export async function EventRankingModalTrigger() {
  const user = await getCurrentUser();
  if (!user) return null;

  const rangeStart = getDateString(LOOKBACK_DAYS);
  const rangeEnd = getDateString(0);

  const attended = await getSavedEventsForUserServer(user.id, 'past');
  if (attended.length < 2) return null;

  const [comparisons, skippedPairs] = await Promise.all([
    getAllEventComparisons(user.id),
    getAllSkippedEventComparisons(user.id),
  ]);

  const eventMap = new Map(attended.map((e) => [String(e.id), e]));

  const comparisonList: ModalComparison[] = comparisons.flatMap((c) => {
      const eventA = eventMap.get(c.eventAId);
      const eventB = eventMap.get(c.eventBId);
      if (!eventA || !eventB) return [];
      return [{
        id: c.id,
        eventA: toModalEvent(eventA),
        eventB: toModalEvent(eventB),
        winnerId: c.winnerId,
      }];
    });

  const allEvents = await getCachedEvents(false);
  const savedIds = new Set(attended.map((e) => String(e.id)));
  const reviewableEvents = allEvents
    .filter((e) => e.startdate >= rangeStart && e.startdate <= rangeEnd)
    .filter((e) => !savedIds.has(String(e.id)))
    .map(toModalEvent);

  return (
    <EventRankingModal
      comparisons={comparisonList}
      skippedPairs={skippedPairs}
      reviewableEvents={reviewableEvents}
      attendedEvents={attended.map(toModalEvent)}
    />
  );
}