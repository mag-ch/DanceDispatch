'use client';

import { useMemo, useState } from 'react';
import { EVENT_BANNERS, type EventBannerType } from '@/lib/event-banners';

type BannerEvent = {
  id: string;
  title: string;
  startdate: string;
  location: string;
  banner: EventBannerType | null;
};

export default function EventBannersClient({ events }: { events: BannerEvent[] }) {
  const [banners, setBanners] = useState(() => new Map(events.map((event) => [event.id, event.banner])));
  const [query, setQuery] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const visibleEvents = useMemo(() => {
    const term = query.trim().toLowerCase();
    return events
      .filter((event) => !term || event.title.toLowerCase().includes(term))
      .sort((a, b) => Number(Boolean(banners.get(b.id))) - Number(Boolean(banners.get(a.id))) || a.startdate.localeCompare(b.startdate))
      .slice(0, 100);
  }, [events, banners, query]);

  const setBanner = async (eventId: string, banner: EventBannerType | null) => {
    setSavingId(eventId);
    setError(null);
    try {
      const response = await fetch('/api/event-banners', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId, banner }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || 'Failed to update banner.');
      setBanners((prev) => new Map(prev).set(eventId, banner));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update banner.');
    } finally {
      setSavingId(null);
    }
  };

  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <h1 className="text-2xl font-semibold text-text">Event banners</h1>
      <p className="mt-1 text-sm text-muted">Highlight events with a banner on their event card. Events with a banner are listed first.</p>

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
        {visibleEvents.map((event) => (
          <li key={event.id} className="flex items-center justify-between gap-3 p-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-text">{event.title}</p>
              <p className="truncate text-xs text-muted">{[event.startdate, event.location].filter(Boolean).join(' · ')}</p>
            </div>
            <select
              value={banners.get(event.id) ?? ''}
              disabled={savingId === event.id}
              onChange={(change) => setBanner(event.id, (change.target.value || null) as EventBannerType | null)}
              className="shrink-0 rounded border border-default bg-surface px-2 py-1 text-sm text-text disabled:opacity-60"
              aria-label={`Banner for ${event.title}`}
            >
              <option value="">No banner</option>
              {Object.entries(EVENT_BANNERS).map(([type, { label }]) => (
                <option key={type} value={type}>{label}</option>
              ))}
            </select>
          </li>
        ))}
        {visibleEvents.length === 0 && <li className="p-3 text-sm text-muted">No matching events.</li>}
      </ul>
    </main>
  );
}
