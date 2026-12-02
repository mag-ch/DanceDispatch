'use client';

import { useMemo, useState } from 'react';
import { EVENT_BANNERS, MAX_BANNER_NOTE_LENGTH, type EventBannerType } from '@/lib/event-banners';

type BannerEvent = {
  id: string;
  title: string;
  startdate: string;
  location: string;
  banner: EventBannerType | null;
  note: string;
};

export default function EventBannersClient({ events }: { events: BannerEvent[] }) {
  const [banners, setBanners] = useState(() => new Map(events.map((event) => [event.id, event.banner])));
  const [notes, setNotes] = useState(() => new Map(events.map((event) => [event.id, event.note])));
  const [savedNotes, setSavedNotes] = useState(() => new Map(events.map((event) => [event.id, event.note])));
  const [query, setQuery] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const visibleEvents = useMemo(() => {
    const term = query.trim().toLowerCase();
    return events
      .filter((event) => !term || event.title.toLowerCase().includes(term))
      .sort((a, b) => a.startdate.localeCompare(b.startdate))
      .slice(0, 100);
  }, [events, query]);

  const setBanner = async (eventId: string, banner: EventBannerType | null, note: string) => {
    setSavingId(eventId);
    setError(null);
    try {
      const response = await fetch('/api/event-banners', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId, banner, note }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || 'Failed to update banner.');
      const savedNote = banner ? note.trim() : '';
      setBanners((prev) => new Map(prev).set(eventId, banner));
      setNotes((prev) => new Map(prev).set(eventId, savedNote));
      setSavedNotes((prev) => new Map(prev).set(eventId, savedNote));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update banner.');
    } finally {
      setSavingId(null);
    }
  };

  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <h1 className="text-2xl font-semibold text-text">Event banners</h1>
      <p className="mt-1 text-sm text-muted">Highlight upcoming events with a banner on their event card, listed by date. The tooltip text is optional; leave it blank to use the banner's default.</p>

      <div className="mt-3 flex flex-wrap gap-3">
        {Object.entries(EVENT_BANNERS).map(([type, { label, swatchClassName }]) => (
          <span key={type} className="inline-flex items-center gap-1.5 text-xs text-muted">
            <span className={`h-3 w-3 rounded-full ${swatchClassName}`} />
            {label}
          </span>
        ))}
      </div>

      <input
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search events by title"
        className="mt-4 w-full rounded border border-default bg-surface px-3 py-2 text-sm text-text"
      />
      {error && <p className="mt-3 text-sm text-red-600" role="alert">{error}</p>}

      <ul className="mt-4 divide-y divide-default rounded-xl border border-default bg-surface">
        {visibleEvents.map((event) => {
          const banner = banners.get(event.id) ?? null;
          return (
          <li key={event.id} className="p-3">
          <div className="flex items-center justify-between gap-3">
            <a
              href={`/events/${event.id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="group min-w-0 rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
            >
              <p className="truncate text-sm font-semibold text-text group-hover:underline">{event.title}</p>
              <p className="truncate text-xs text-muted">{[event.startdate, event.location].filter(Boolean).join(' · ')}</p>
            </a>
            <select
              value={banner ?? ''}
              disabled={savingId === event.id}
              onChange={(change) => setBanner(event.id, (change.target.value || null) as EventBannerType | null, notes.get(event.id) ?? '')}
              className="shrink-0 rounded border border-default bg-surface px-2 py-1 text-sm text-text disabled:opacity-60"
              aria-label={`Banner for ${event.title}`}
            >
              <option value="">No banner</option>
              {Object.entries(EVENT_BANNERS).map(([type, { label }]) => (
                <option key={type} value={type}>{label}</option>
              ))}
            </select>
          </div>
          {banner && (
            <input
              type="text"
              value={notes.get(event.id) ?? ''}
              maxLength={MAX_BANNER_NOTE_LENGTH}
              disabled={savingId === event.id}
              onChange={(change) => setNotes((prev) => new Map(prev).set(event.id, change.target.value))}
              onBlur={() => {
                const draft = (notes.get(event.id) ?? '').trim();
                if (draft !== (savedNotes.get(event.id) ?? '')) void setBanner(event.id, banner, draft);
              }}
              placeholder={EVENT_BANNERS[banner].defaultNote}
              aria-label={`Tooltip text for ${event.title}`}
              className="mt-2 w-full rounded border border-default bg-surface px-2 py-1 text-xs text-text"
            />
          )}
          </li>
          );
        })}
        {visibleEvents.length === 0 && <li className="p-3 text-sm text-muted">No matching events.</li>}
      </ul>
    </main>
  );
}
