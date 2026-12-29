'use client';

import { useEffect, useRef, useState } from 'react';
import Thumbnail from '@/app/components/Thumbnail';
import { formatDateOnly } from '@/lib/date-utils';
import type { Event } from '@/lib/utils';

interface DuplicateEventsStepProps {
    events: Event[];
    onSelectExisting: (eventId: string) => void;
    onContinue: () => void;
    onEdit: () => void;
}

export function DuplicateEventsStep({ events, onSelectExisting, onContinue, onEdit }: DuplicateEventsStepProps) {
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const sectionRef = useRef<HTMLElement>(null);

    // The modal is usually scrolled to the submit button when this step appears.
    useEffect(() => {
        sectionRef.current?.scrollIntoView({ block: 'start' });
    }, []);

    return (
        <section ref={sectionRef} className="space-y-4">
            <div>
                <h3 className="text-lg font-semibold text-text">
                    {events.length === 1 ? 'Is this your event?' : 'Are any of these your event?'}
                </h3>
                <p className="mt-1 text-sm text-muted">Select a match, or proceed if yours is not listed.</p>
            </div>

            <ul className="space-y-3">
                {events.map((event) => {
                    const isSelected = event.id === selectedId;
                    return (
                        <li key={event.id}>
                            <button
                                type="button"
                                aria-pressed={isSelected}
                                onClick={() => setSelectedId(isSelected ? null : event.id)}
                                className={`flex w-full flex-col gap-4 rounded-xl border-4 bg-surface p-3 text-left sm:flex-row ${isSelected ? 'border-accent' : 'border-default'}`}
                            >
                                <Thumbnail
                                    src={event.imageurl?.trim() || '/images/default_events.jpg'}
                                    alt={`Flyer for ${event.title}`}
                                    width={352}
                                    height={448}
                                    sizes="(min-width: 640px) 176px, 75vw"
                                    className="h-56 w-full shrink-0 rounded-lg object-contain sm:w-44"
                                />
                                <span className="block min-w-0 flex-1 space-y-1 break-words text-sm text-text">
                                    <span className="block text-base font-semibold">{event.title}</span>
                                    <span className="block">Starts: {formatDateOnly(event.startdate, event.starttime)}</span>
                                    <span className="block">Ends: {formatDateOnly(event.enddate || event.startdate, event.endtime)}</span>
                                    <span className="block">Location: {event.location || 'Not listed'}</span>
                                    <span className="block">
                                        Price: {event.price === undefined ? 'Not listed' : event.price === 0 ? 'Free' : `$${event.price}`}
                                    </span>
                                    {!!event.hostNames?.length && (
                                        <span className="block">Hosts: {event.hostNames.join(', ')}</span>
                                    )}
                                    {event.description && (
                                        <span className="mt-2 line-clamp-3 whitespace-pre-line text-muted">{event.description}</span>
                                    )}
                                </span>
                            </button>
                        </li>
                    );
                })}
            </ul>

            <div className="flex flex-wrap gap-2">
                {selectedId && (
                    <button
                        type="button"
                        onClick={() => onSelectExisting(selectedId)}
                        className="btn-highlighted rounded-lg px-4 py-2 text-sm font-semibold"
                    >
                        Yes, view this event
                    </button>
                )}
                <button
                    type="button"
                    onClick={onContinue}
                    className="rounded-lg border border-default px-4 py-2 text-sm font-semibold text-text hover-bg-accent-soft"
                >
                    No, proceed with submission
                </button>
                <button
                    type="button"
                    onClick={onEdit}
                    className="rounded-lg border border-default px-4 py-2 text-sm font-semibold text-text hover-bg-accent-soft"
                >
                    Edit my details
                </button>
            </div>
        </section>
    );
}
