'use client';
import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Star, MapPin, Calendar, Share2, X } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthContext';
import { Event, EventReview, Host, resolveImageUrl, resolveServerImageUrl } from '@/lib/utils';
import { DisplayEventReview, EventMediaGallery, ReviewModal } from '@/app/components/EventReview';
import { SaveEventButton } from '@/app/components/SaveEventButton';
import { RelatedEventCard } from '@/app/components/EventCard';
import { hostChipClass, hostTypeLabel } from '@/app/components/HostChip';
import { ShareModal } from '@/app/components/ShareModal';
import { AuthRequiredModal } from '@/app/components/AuthRequiredModal';
import { BadgeChipsInline } from '@/app/components/UserBadgesInline';
import { openInMaps } from '@/lib/utils_supabase';
import { HostSelector } from '@/app/components/HostSelector';
import { renderDescriptionWithLineBreaks } from '@/app/components/Components';
import { isPastEvent as eventHasEnded } from '@/lib/event-attendance';


interface EventDetailClientProps {
    event: Event;
    eventReviews: EventReview[];
    relatedEvents: Event[];
    venueAddress: string;
    submittedBy?: { id: string; username: string } | null;
    showReviewModal?: boolean;
    hostPreviousReviewsMap?: Map<string, Array<{ eventId: string; eventName: string; username: string; rating: number; averageRating: number; comment: string; createdAt: string }>>;
    venuePreviousReviewsMap?: Map<string, Array<{ eventId: string; eventName: string; username: string; rating: number; averageRating: number; comment: string; createdAt: string }>>;
    rsvpUsers?: Array<{
        userId: string;
        username: string;
        profilePicture: string | null;
        savedAt: string;
        badges: Array<{
            id: string;
            code: string;
            name: string;
            icon: string | null;
            tier: 'bronze' | 'silver' | 'gold' | 'platinum';
            sortOrder: number;
            unlockedAt: string;
        }>;
    }>;
}


function formatCompactDate(value: string): string {
    const timestamp = Date.parse(value);
    if (Number.isNaN(timestamp)) {
        return 'Recently';
    }

    return new Date(timestamp).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
    });
}


export function EventDetailClient({ event, eventReviews, relatedEvents, venueAddress, submittedBy = null, showReviewModal = false, hostPreviousReviewsMap = new Map(), venuePreviousReviewsMap = new Map(), rsvpUsers = [] }: EventDetailClientProps) {
    const { session, loading: authLoading } = useAuth();
    const router = useRouter();
    const creditedSubmitter = submittedBy ?? {
        id: '6e4ebd27-9af5-4061-b049-e5e884091817',
        username: 'li_aolin',
    };
    const locationName = event.location?.trim() || 'Location Revealed To Ticket Holders';
    // Private reviews are only visible to their author, so exclude them from lists and counts.
    const visibleReviews = eventReviews.filter(
        (review) => review.privacyLevel !== 'private' || (!!session?.user?.id && review.userId === session.user.id)
    );
    const preEventReviews = visibleReviews.filter((review) => review.isPreEvent);
    const postEventReviews = visibleReviews.filter((review) => !review.isPreEvent);
    const [isReviewModalOpen, setIsReviewModalOpen] = useState(false);
    const [isSavedEvent, setIsSavedEvent] = useState<boolean | null>(null);
    const [, setClockTick] = useState(0);
    const openedReviewFromUrl = useRef(false);
    const [showShareModal, setShowShareModal] = useState(false);
    const [showImageModal, setShowImageModal] = useState(false);
    const [showAttendanceConfirmModal, setShowAttendanceConfirmModal] = useState(false);
    const [isConfirmingAttendance, setIsConfirmingAttendance] = useState(false);
    const [attendanceConfirmError, setAttendanceConfirmError] = useState<string | null>(null);
    const [isEditingHosts, setIsEditingHosts] = useState(false);
    const [eventHosts, setEventHosts] = useState(() =>
        (event.hostNames ?? []).map((name, index) => ({
            id: event.hostIDs?.[index] ?? `${index}`,
            name,
            host_type: event.hostTypes?.[index] ?? 'DJ',
        }))
    );

    const previousReviewGroups = (() => {
        type PreviousReview = { eventId: string; eventName: string; username: string; rating: number; comment: string; createdAt: string };
        type PreviousReviewGroup = { key: string; sourceLabel: string; averageRating: number; ratingCount: number; textReviews: PreviousReview[] };
        const groups = new Map<string, PreviousReviewGroup>();

        const addSourceReviews = (
            key: string,
            sourceLabel: string,
            reviews: PreviousReview[]
        ) => {
            const ratings = reviews.filter((review) => review.rating > 0).map((review) => review.rating);
            if (ratings.length === 0) return;

            groups.set(key, {
                key,
                sourceLabel,
                averageRating: ratings.reduce((total, rating) => total + rating, 0) / ratings.length,
                ratingCount: ratings.length,
                textReviews: reviews
                    .filter((review) => review.comment.trim())
                    .sort((first, second) => Date.parse(second.createdAt) - Date.parse(first.createdAt)),
            });
        };

        hostPreviousReviewsMap.forEach((reviews, hostId) => {
            const host = eventHosts.find((item) => item.id === hostId);
            const hostName = host?.name || 'Host';
            addSourceReviews(`host:${hostId}`, `${host?.host_type ?? 'Host'}: ${hostName}`, reviews);
        });

        venuePreviousReviewsMap.forEach((reviews, venueId) => {
            addSourceReviews(`venue:${venueId}`, `Venue: ${locationName}`, reviews);
        });

        return Array.from(groups.values());
    })();
    const [selectedHostIds, setSelectedHostIds] = useState<string[]>([]);

    const hostSelectionChanged = () =>
        selectedHostIds.length !== eventHosts.length ||
        selectedHostIds.some((hostId) => !eventHosts.some((host) => host.id === hostId));
    const resetHostSelection = () => {
        setSelectedHostIds(eventHosts.map((host) => host.id));
    };
    const [isSavingHosts, setIsSavingHosts] = useState(false);
    const [hostEditorError, setHostEditorError] = useState<string | null>(null);
    const [showAuthModal, setShowAuthModal] = useState(false);
    const [isEditingEventDetails, setIsEditingEventDetails] = useState(false);
    const [isSavingEventDetails, setIsSavingEventDetails] = useState(false);
    const [eventDetailEditError, setEventDetailEditError] = useState<string | null>(null);
    const [editNotice, setEditNotice] = useState<string | null>(null);
    const [eventDetailEditForm, setEventDetailEditForm] = useState({
        title: event.title ?? '',
        startdate: event.startdate ?? '',
        starttime: event.starttime ? event.starttime.slice(0, 5) : '',
        enddate: event.enddate ?? '',
        endtime: event.endtime ? event.endtime.slice(0, 5) : '',
        description: event.description ?? '',
        location: event.location ?? '',
        externallink: event.externallink ?? '',
        price: event.price?.toString() ?? '',
    });
    const isPastEvent = eventHasEnded(event);

    useEffect(() => {
        const timer = window.setInterval(() => setClockTick((tick) => tick + 1), 60_000);
        return () => window.clearInterval(timer);
    }, []);

    useEffect(() => {
        let isMounted = true;

        if (authLoading || !session) {
            setIsSavedEvent(null);
            return () => {
                isMounted = false;
            };
        }

        fetch(`/api/users/saved-events/${event.id}`, { cache: 'no-store' })
            .then((response) => {
                if (!response.ok) throw new Error('Failed to load attendance status');
                return response.json();
            })
            .then((data) => {
                if (typeof data.isSaved !== 'boolean' || typeof data.isPastEvent !== 'boolean') {
                    throw new Error('Invalid attendance status response');
                }
                if (isMounted) {
                    setIsSavedEvent(data.isSaved);
                }
            })
            .catch((error) => {
                console.error('Failed to load attendance status', error);
                if (isMounted) {
                    setIsSavedEvent(null);
                }
            });

        return () => {
            isMounted = false;
        };
    }, [authLoading, event.id, session]);

    const openReviewFlow = async () => {
        if (!session) {
            setShowAuthModal(true);
            return;
        }

        try {
            const response = await fetch(`/api/users/saved-events/${event.id}`, { cache: 'no-store' });
            const data = await response.json();
            if (!response.ok || typeof data.isSaved !== 'boolean' || typeof data.isPastEvent !== 'boolean') {
                throw new Error(data.error || 'Failed to load attendance status');
            }
            setIsSavedEvent(data.isSaved);
            setAttendanceConfirmError(null);
            if (!data.isPastEvent || data.isSaved) {
                setIsReviewModalOpen(true);
            } else {
                setShowAttendanceConfirmModal(true);
            }
        } catch (error) {
            setAttendanceConfirmError(error instanceof Error ? error.message : 'Failed to load attendance status');
        }
    };

    // Full navigation to the canonical event URL: refreshes server data and drops params like ?showReviewModal=true.
    const reloadEventPage = () => {
        window.location.assign(`/events/${event.id}`);
    };

    useEffect(() => {
        if (authLoading || !showReviewModal || openedReviewFromUrl.current) return;
        openedReviewFromUrl.current = true;
        void openReviewFlow();
    }, [authLoading, showReviewModal, session]);

    const handleConfirmPastAttendance = async () => {
        if (!session) {
            setShowAttendanceConfirmModal(false);
            setShowAuthModal(true);
            return;
        }

        try {
            setIsConfirmingAttendance(true);
            setAttendanceConfirmError(null);

            const response = await fetch(`/api/users/saved-events/${event.id}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ saveToggle: true, attendanceConfirmed: true }),
            });
            const payload = await response.json();
            if (!response.ok) throw new Error(payload.error || 'Failed to mark attendance');
            setIsSavedEvent(true);
            setShowAttendanceConfirmModal(false);
            setIsReviewModalOpen(true);
            router.refresh();
        } catch (error) {
            setAttendanceConfirmError(error instanceof Error ? error.message : 'Failed to mark attendance');
        } finally {
            setIsConfirmingAttendance(false);
        }
    };

    const [eventImageSrc, setEventImageUrl] = useState(event.imageurl?.trim() || '/images/default_events.jpg');

    useEffect(() => {
        const fetchImageUrl = async () => {
            const url = await resolveServerImageUrl(event.imageurl, '/images/default_events.jpg');
            setEventImageUrl(url);
        };
        void fetchImageUrl();
    }, [event.imageurl]);

    useEffect(() => {
        setEventHosts(
            (event.hostNames ?? []).map((name, index) => ({
                id: event.hostIDs?.[index] ?? `${index}`,
                name,
                host_type: event.hostTypes?.[index] ?? 'DJ',
            }))
        );
    }, [event.hostIDs, event.hostNames, event.hostTypes]);

    useEffect(() => {
        setEventDetailEditForm({
            title: event.title ?? '',
            startdate: event.startdate ?? '',
            starttime: event.starttime ? event.starttime.slice(0, 5) : '',
            enddate: event.enddate ?? '',
            endtime: event.endtime ? event.endtime.slice(0, 5) : '',
            description: event.description ?? '',
            location: event.location ?? '',
            externallink: event.externallink ?? '',
            price: event.price?.toString() ?? '',
        });
    }, [event.description, event.enddate, event.endtime, event.externallink, event.id, event.location, event.price, event.startdate, event.starttime, event.title]);

    const formatEventDate = (dateStr?: string) => {
        if (!dateStr) return 'Date TBD';

        const normalized = dateStr.trim();
        const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(normalized);
        if (match) {
            const year = Number(match[1]);
            const month = Number(match[2]) - 1;
            const day = Number(match[3]);
            // Use local noon to avoid DST/UTC boundary shifts.
            return new Date(year, month, day, 12, 0, 0).toDateString();
        }

        const parsed = new Date(normalized);
        return Number.isNaN(parsed.getTime()) ? normalized : parsed.toDateString();
    };

    const eventStartAt = event.startdate && event.starttime
        ? `${event.startdate}T${event.starttime}`
        : event.startdate ?? null;

    const normalizeTimeInput = (value: string) => {
        if (!value) return '';
        return value.length === 5 ? `${value}:00` : value;
    };

    const openEventDetailsEditor = () => {
        setEventDetailEditError(null);
        setEventDetailEditForm({
            title: event.title ?? '',
            startdate: event.startdate ?? '',
            starttime: event.starttime ? event.starttime.slice(0, 5) : '',
            enddate: event.enddate ?? '',
            endtime: event.endtime ? event.endtime.slice(0, 5) : '',
            description: event.description ?? '',
            location: event.location ?? '',
            externallink: event.externallink ?? '',
            price: event.price?.toString() ?? '',
        });
        resetHostSelection();
        setIsEditingEventDetails(true);
    };

    const handleSaveEventDetails = async () => {
        try {
            setIsSavingEventDetails(true);
            setEventDetailEditError(null);

            const payload: Record<string, string | number | null | string[]> = {};
            if (eventDetailEditForm.title.trim() !== (event.title ?? '')) payload.title = eventDetailEditForm.title.trim();
            if (eventDetailEditForm.startdate !== (event.startdate ?? '') || eventDetailEditForm.starttime !== (event.starttime?.slice(0, 5) ?? '')) {
                payload.start = eventDetailEditForm.startdate + 'T' + normalizeTimeInput(eventDetailEditForm.starttime);
            }
            if (eventDetailEditForm.enddate !== (event.enddate ?? '') || eventDetailEditForm.endtime !== (event.endtime?.slice(0, 5) ?? '')) {
                payload.end = eventDetailEditForm.enddate + 'T' + normalizeTimeInput(eventDetailEditForm.endtime);
            }
            if (eventDetailEditForm.description.trim() !== (event.description ?? '')) payload.description = eventDetailEditForm.description;
            if (eventDetailEditForm.location.trim() !== (event.location ?? '')) payload.location = eventDetailEditForm.location.trim();
            if (eventDetailEditForm.externallink.trim() !== (event.externallink ?? '')) payload.externallink = eventDetailEditForm.externallink.trim();
            if (eventDetailEditForm.price !== (event.price?.toString() ?? '')) {
                payload.price = eventDetailEditForm.price === '' ? null : Number(eventDetailEditForm.price);
            }
            if (hostSelectionChanged()) payload.hostIds = selectedHostIds;
            if (Object.keys(payload).length === 0) {
                setIsEditingEventDetails(false);
                setEditNotice('No changes to submit.');
                return;
            }

            const response = await fetch(`/api/events/${event.id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });
            const data = await response.json().catch(() => null);

            if (!response.ok) {
                throw new Error(data?.error ?? 'Failed to update event');
            }

            setIsEditingEventDetails(false);
            setEditNotice(data?.changed ? 'Changes submitted for approval.' : 'No changes to submit.');
        } catch (error) {
            setEventDetailEditError(error instanceof Error ? error.message : 'Failed to update event');
        } finally {
            setIsSavingEventDetails(false);
        }
    };

    const handleHostEditorToggle = async () => {
        if (!session) {
            return;
        }

        if (!isEditingHosts) {
            setHostEditorError(null);
            resetHostSelection();
            setIsEditingHosts(true);
            return;
        }

        try {
            setIsSavingHosts(true);
            setHostEditorError(null);

            if (!hostSelectionChanged()) {
                setIsEditingHosts(false);
                return;
            }

            const response = await fetch(`/api/events/${event.id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ hostIds: selectedHostIds }),
            });
            const data = await response.json().catch(() => null);

            if (!response.ok) {
                throw new Error(data?.error ?? 'Failed to update hosts');
            }
            setSelectedHostIds([]);
            setIsEditingHosts(false);
            setEditNotice(data?.changed ? 'Host changes submitted for approval.' : 'No changes to submit.');
        } catch (error) {
            setHostEditorError(error instanceof Error ? error.message : 'Failed to update hosts');
        } finally {
            setIsSavingHosts(false);
        }
    };

    return (
        <div className="min-h-screen bg-bg">
            {editNotice && <p role="status" className="mx-auto max-w-6xl px-4 pt-4 text-sm text-text">{editNotice}</p>}
            {/* Flyer Section */}
            <div className="relative w-full h-96 bg-bg group">
                <button
                    type="button"
                    className="absolute inset-0 block cursor-zoom-in"
                    onClick={() => setShowImageModal(true)}
                    aria-label={`Open full image for ${event.title}`}
                >
                    <Image
                        src={eventImageSrc}
                        alt={event.title}
                        fill
                        className="object-cover"
                        loading="eager"
                        priority
                    />
                </button>
                <button
                    className="absolute top-4 left-4 bg-black bg-opacity-40 hover:bg-opacity-80 text-white font-semibold px-3 py-2 rounded-lg transition-all flex items-center gap-2 z-10"
                    onClick={async () => {
                        const url = prompt('Enter image URL:');
                        if (url && event?.id) {
                            const response = await fetch(`/api/events/${event.id}`, {
                                method: 'PATCH',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ imageurl: url })
                            });
                            const data = await response.json().catch(() => null);
                            setEditNotice(response.ok
                                ? (data?.changed ? 'Image submitted for approval.' : 'No changes to submit.')
                                : (data?.error ?? 'Failed to submit image'));
                        }
                    }}
                >
                    📸 Upload
                </button>
            </div>

           {showImageModal && (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 px-4 py-6"
                    onPointerDown={(event) => {
                        if (event.target === event.currentTarget) {
                            setShowImageModal(false);
                        }
                    }}
                    onClick={(event) => {
                        if (event.target === event.currentTarget) {
                            setShowImageModal(false);
                        }
                    }}
                    role="dialog"
                    aria-modal="true"
                    aria-label={`${event.title} image preview`}
                >
                    <button
                        type="button"
                        onClick={() => setShowImageModal(false)}
                        className="absolute right-4 top-3 z-10 rounded-full p-2 !text-white transition hover:bg-white/10"
                        aria-label="Close image preview"
                    >
                        <X size={24} />
                    </button>
                    <div className="relative flex h-[calc(100dvh-7rem)] w-full items-center justify-center">
                        <div
                            className="relative h-full w-full overflow-hidden rounded-2xl"
                            onPointerDown={(event) => event.stopPropagation()}
                            onClick={(e) => e.stopPropagation()}
                        >
                            <Image
                                src={eventImageSrc}
                                alt={event.title}
                                fill
                                className="object-contain"
                                sizes="100vw"
                            />
                        </div>
                    </div>
                </div>
            )}

            {/* Main Content */}
            {isEditingEventDetails && (
                <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 px-4 py-6">
                    <div className="flex w-full max-w-2xl max-h-[85dvh] flex-col rounded-2xl bg-surface p-6 shadow-2xl">
                        <div className="mb-4 flex items-center justify-between">
                            <h2 className="text-2xl font-bold text-text">Edit Event Details</h2>
                            <button
                                type="button"
                                className="rounded-full p-2 text-muted transition hover:bg-accent"
                                onClick={() => setIsEditingEventDetails(false)}
                                aria-label="Close editor"
                            >
                                <X size={20} />
                            </button>
                        </div>
                        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-2">
                            <div>
                                <label className="mb-1 block text-sm font-semibold text-text">Event name</label>
                                <input
                                    type="text"
                                    value={eventDetailEditForm.title}
                                    onChange={(event) => setEventDetailEditForm((current) => ({ ...current, title: event.target.value }))}
                                    className="w-full rounded-lg border border-default bg-bg px-3 py-2 text-text outline-none"
                                />
                            </div>
                            <div className="grid gap-4 md:grid-cols-2">
                                <div>
                                    <label className="mb-1 block text-sm font-semibold text-text">Start date</label>
                                    <input
                                        type="date"
                                        value={eventDetailEditForm.startdate}
                                        onChange={(event) => setEventDetailEditForm((current) => ({ ...current, startdate: event.target.value }))}
                                        className="w-full rounded-lg border border-default bg-bg px-3 py-2 text-text outline-none"
                                    />
                                </div>
                                <div>
                                    <label className="mb-1 block text-sm font-semibold text-text">Start time</label>
                                    <input
                                        type="time"
                                        value={eventDetailEditForm.starttime}
                                        onChange={(event) => setEventDetailEditForm((current) => ({ ...current, starttime: event.target.value }))}
                                        className="w-full rounded-lg border border-default bg-bg px-3 py-2 text-text outline-none"
                                    />
                                </div>
                            </div>
                            <div className="grid gap-4 md:grid-cols-2">
                                <div>
                                    <label className="mb-1 block text-sm font-semibold text-text">End date</label>
                                    <input
                                        type="date"
                                        value={eventDetailEditForm.enddate}
                                        onChange={(event) => setEventDetailEditForm((current) => ({ ...current, enddate: event.target.value }))}
                                        className="w-full rounded-lg border border-default bg-bg px-3 py-2 text-text outline-none"
                                    />
                                </div>
                                <div>
                                    <label className="mb-1 block text-sm font-semibold text-text">End time</label>
                                    <input
                                        type="time"
                                        value={eventDetailEditForm.endtime}
                                        onChange={(event) => setEventDetailEditForm((current) => ({ ...current, endtime: event.target.value }))}
                                        className="w-full rounded-lg border border-default bg-bg px-3 py-2 text-text outline-none"
                                    />
                                </div>
                            </div>
                            <div>
                                <label className="mb-1 block text-sm font-semibold text-text">Description</label>
                                <textarea
                                    value={eventDetailEditForm.description}
                                    onChange={(event) => setEventDetailEditForm((current) => ({ ...current, description: event.target.value }))}
                                    rows={5}
                                    className="w-full rounded-lg border border-default bg-bg px-3 py-2 text-text outline-none"
                                />
                            </div>
                            <div>
                                <label className="mb-1 block text-sm font-semibold text-text">Location</label>
                                <input
                                    type="text"
                                    value={eventDetailEditForm.location}
                                    onChange={(event) => setEventDetailEditForm((current) => ({ ...current, location: event.target.value }))}
                                    className="w-full rounded-lg border border-default bg-bg px-3 py-2 text-text outline-none"
                                />
                            </div>
                            <div className="grid gap-4 md:grid-cols-2">
                                <div>
                                    <label className="mb-1 block text-sm font-semibold text-text">External link</label>
                                    <input
                                        type="url"
                                        value={eventDetailEditForm.externallink}
                                        onChange={(event) => setEventDetailEditForm((current) => ({ ...current, externallink: event.target.value }))}
                                        className="w-full rounded-lg border border-default bg-bg px-3 py-2 text-text outline-none"
                                    />
                                </div>
                                <div>
                                    <label className="mb-1 block text-sm font-semibold text-text">Price</label>
                                    <input
                                        type="number"
                                        min="0"
                                        step="0.01"
                                        value={eventDetailEditForm.price}
                                        onChange={(event) => setEventDetailEditForm((current) => ({ ...current, price: event.target.value }))}
                                        className="w-full rounded-lg border border-default bg-bg px-3 py-2 text-text outline-none"
                                    />
                                </div>
                            </div>
                            <div>
                                <div className="mb-3 flex items-center justify-between gap-3">
                                    <h3 className="text-lg font-semibold text-text">Hosts</h3>
                                    <span className="text-sm text-muted">Select the hosts attached to this event</span>
                                </div>
                                <HostSelector
                                    selectedHostIds={selectedHostIds}
                                    onSelectedHostIdsChange={setSelectedHostIds}
                                    existingHosts={eventHosts}
                                    maxHeightClassName="max-h-48"
                                />
                            </div>
                            {eventDetailEditError && <p className="text-sm text-red-500">{eventDetailEditError}</p>}
                        </div>
                        <div className="mt-6 flex justify-end gap-3">
                            <button
                                type="button"
                                className="rounded-lg border border-default px-4 py-2 font-semibold text-text transition hover:bg-accent"
                                onClick={() => setIsEditingEventDetails(false)}
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                className="rounded-lg bg-accent px-4 py-2 font-semibold text-text transition hover:bg-accent-soft disabled:opacity-60"
                                onClick={handleSaveEventDetails}
                                disabled={isSavingEventDetails}
                            >
                                {isSavingEventDetails ? 'Saving...' : 'Save Changes'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            <div className="max-w-6xl mx-auto px-4 py-8">
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                    {/* Left Column */}
                    <div className="lg:col-span-2">
                        {/* Title & Actions */}
                        <div className="mb-6">
                            <h1 className="text-4xl font-bold mb-4 text-text">{event.title}</h1>
                            <div className="flex flex-wrap gap-4">
                                <SaveEventButton
                                    eventId={event.id}
                                    initialSaved={isSavedEvent ?? undefined}
                                    onSavedChange={(saved) => { setIsSavedEvent(saved); router.refresh(); }}
                                    onReview={() => setIsReviewModalOpen(true)}
                                />
                                <button className="p-2 hover:bg-accent" onClick={() => setShowShareModal(true)} type="button">
                                    <Share2 className="text-gray-600"/>
                                </button>
                                {isPastEvent ? (
                                    <button
                                        type="button"
                                        onClick={() => { void openReviewFlow(); }}
                                        className=" btn-highlighted px-6 py-2 rounded-lg font-semibold transition"
                                    >
                                        Log Your Experience
                                    </button>
                                ) : (event.externallink && event.externallink.length > 3) && <a
                                    href={event.externallink}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className=" btn-highlighted px-6 py-2 rounded-lg font-semibold transition"
                                >
                                    {event.price != undefined ? (event.price == 0 ? 'Free RSVP' : `Buy Tickets - From $${event.price}`) : 'Buy Tickets'}
                                </a>}
                                {session && (
                                    <button
                                        type="button"
                                        className="px-4 py-2 rounded-lg font-semibold text-text border border-default hover:bg-accent transition"
                                        onClick={openEventDetailsEditor}
                                    >
                                        ✎ Edit Details
                                    </button>
                                )}
                                {(!event.externallink || event.externallink.length <= 3) && event.price != undefined && <span className="px-2 py-2 rounded-lg font-semibold text-muted">
                                    {event.price != undefined ? (event.price == 0 ? 'Free Event' : `$${event.price}`) : 'Price TBD'}
                                </span>}
                            </div>
                            <p className="mt-3 text-sm text-muted lg:hidden">
                                Submitted by:{' '}
                                <Link href={`/users/${creditedSubmitter.id}`} className="font-semibold text-text hover:underline">
                                    {creditedSubmitter.username}
                                </Link>
                            </p>
                        </div>

                        {/* Event Details */}
                        <div className="bg-surface rounded-lg p-6 mb-6 space-y-4">
                            <div className="flex items-center gap-3">
                                <Calendar className="text-blue-600" />
                                <div>
                                    <p className="text-sm text-muted">Date</p>
                                    <p className="font-semibold text-text">{formatEventDate(event.startdate)}</p>
                                </div>
                            </div>
                            <div className="flex items-center gap-3">
                                <Calendar className="text-blue-600" />
                                <div>
                                    <p className="text-sm text-muted">Time</p>
                                    <p className="font-semibold text-text">{new Date(`2000-01-01 ${event.starttime}`).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })} to {new Date(`2000-01-01 ${event.endtime}`).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })}</p>
                                </div>
                            </div>
                            <div className="flex items-center gap-3">
                                <MapPin className="text-blue-600 shrink-0" />
                                <div>
                                    <p className="text-sm text-muted">Location</p>
                                    {event.location?.trim() ? (
                                        <button type="button" onClick={() => openInMaps(event.location)} className="font-semibold text-text hover:text-blue-500 hover:underline">
                                            {locationName}
                                        </button>
                                    ) : (
                                        <p className="font-semibold text-text">{locationName}</p>
                                    )}
                                </div>
                            </div>
                        </div>

                        {/* Description */}
                        {event.description && (
                            <div className="bg-surface rounded-lg p-6 mb-6">
                                <h2 className="text-2xl font-bold mb-4 text-text">About</h2>
                                <p className="text-text">{renderDescriptionWithLineBreaks(event.description)}</p>
                            </div>
                        )}

                        <div className="mb-6 rounded-2xl border border-cyan-300/35 bg-gradient-to-br from-cyan-50 via-surface to-amber-50 p-4 shadow-[0_12px_35px_rgba(8,145,178,0.14)] dark:from-cyan-500/10 dark:via-surface dark:to-amber-500/10 lg:hidden">
                            <div className="mb-3 flex items-end justify-between gap-3">
                                <div>
                                    <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-cyan-700 dark:text-cyan-300">{isPastEvent ? "Who Attended" : "Who's Going?"} ({rsvpUsers.length})</p>
                                </div>
                            </div>

                            {rsvpUsers.length === 0 ? (
                                <p className="text-sm text-muted">No RSVPs yet. Be the first to join.</p>
                            ) : (
                                <div className="overflow-x-auto overflow-y-hidden pb-2">
                                    {/* {!session && (
                                        <>
                                            {setShowAuthModal(true)}
                                            <p className="mb-2 text-sm text-muted">Log in to see who is attending.</p>
                                        </>
                                    )} */}
                                    <div className="flex min-w-max snap-x snap-mandatory gap-2 pr-2 sm:gap-3">
                                        {rsvpUsers.map((rsvpUser) => {
                                            const displayName = rsvpUser.username;
                                            const avatarLetter = (displayName || 'U').charAt(0).toUpperCase();

                                            return (
                                                <Link
                                                    key={rsvpUser.userId}
                                                    href={`/users/${rsvpUser.userId}`}
                                                    className="group h-[60px] w-[150px] shrink-0 snap-start rounded-xl border border-cyan-200/60 bg-bg/80 p-3 shadow-sm transition duration-300 hover:-translate-y-1 hover:border-cyan-400/70 hover:shadow-[0_12px_26px_rgba(8,145,178,0.2)] dark:bg-bg/75"
                                                >
                                                    <div className="flex items-center gap-2">
                                                        {rsvpUser.profilePicture ? (
                                                            <Image
                                                                src={rsvpUser.profilePicture}
                                                                alt={displayName}
                                                                width={32}
                                                                height={32}
                                                                className="h-8 w-8 rounded-full object-cover"
                                                            />
                                                        ) : (
                                                            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-cyan-100 text-xs font-bold text-cyan-800 dark:bg-cyan-500/20 dark:text-cyan-200">
                                                                {avatarLetter}
                                                            </div>
                                                        )}
                                                        <p className="truncate text-xs font-semibold text-text">{displayName}</p>
                                                    </div>
{/* 
                                                    <div className="mt-2 min-h-[20px]">
                                                        <BadgeChipsInline badges={rsvpUser.badges} maxBadges={1} showNames={true} />
                                                    </div> */}
                                                </Link>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}
                        </div>

                        {eventReviews.length > 0 && (
                          <div>
                            <EventMediaGallery
                            eventId={event.id}
                            />
                        </div>
                        )}
                      
                        {/* Hosts */}
                        {(eventHosts.length > 0 || session) &&
                        ( <div className="bg-surface rounded-lg p-4 mb-6"> 
                            <div className="mb-4 flex items-center justify-between gap-4">
                                <h2 className="text-2xl font-bold text-text">Hosted By</h2>
                                {session && (
                                    <button
                                        type="button"
                                        className="rounded-lg border border-default px-4 py-2 text-sm font-semibold text-text transition hover-bg-accent-soft disabled:opacity-60"
                                        onClick={handleHostEditorToggle}
                                        disabled={isSavingHosts}
                                    >
                                        {isEditingHosts ? (isSavingHosts ? 'Saving...' : 'Done') : 'Edit Hosts'}
                                    </button>
                                )}
                            </div>
                            {isEditingHosts ? (
                                <div>
                                    <p className="mb-3 text-sm text-muted">Choose additional hosts to attach to this event.</p>
                                    <HostSelector
                                        selectedHostIds={selectedHostIds}
                                        onSelectedHostIdsChange={setSelectedHostIds}
                                        existingHosts={eventHosts}
                                    />
                                    {hostEditorError && <p className="mt-3 text-sm text-red-500">{hostEditorError}</p>}
                                </div>
                            ) : eventHosts.length > 0 ? eventHosts.map((host) => (
                                <a key={host.id} href={`/hosts/${encodeURIComponent(host.id)}`} title={hostTypeLabel(host.host_type)} className={`text-sm font-bold px-3 py-1 rounded m-2 inline-block transition ${hostChipClass(host.host_type)}`}>
                                    {host.name.trim().replace(/[\[\]']/g, '')}
                                </a>
                            )) : (
                                <p className="text-sm text-muted">No hosts listed yet.</p>
                            )}
                        </div>)}  

                        {/* Venue */}
                        <div className="bg-surface rounded-lg p-6 mb-6">
                            <h2 className="text-2xl text-text font-bold mb-4">Venue Information</h2>
                            {event.location?.trim() && event.locationid ? (
                                <a href={`/venues/${encodeURIComponent(event.locationid)}`} className="block border rounded-lg p-4 hover:shadow-md transition">
                                    <h3 className="font-semibold text-text text-lg mb-2">{locationName}</h3>
                                    <div className="flex items-center gap-2 text-muted">
                                        <MapPin size={18} />
                                        <p className="text-sm">{venueAddress}</p>
                                    </div>
                                </a>
                            ) : (
                                <p className="text-muted">{locationName}</p>
                            )}
                        </div>

                        {/* Comments (before the event) */}
                        {preEventReviews.length > 0 && (
                            <div className="bg-surface rounded-lg p-6 mb-6">
                                <h2 className="text-2xl font-bold mb-4 text-text">
                                    Comments ({preEventReviews.length})
                                </h2>
                                {preEventReviews.map((review, index) => (
                                    <DisplayEventReview key={review.id ?? index} review={review} />
                                ))}
                            </div>
                        )}

                        {/* Reviews Section (after the event started) */}
                        <div className="bg-surface rounded-lg p-6">
                            <h2 className="text-2xl font-bold mb-4 text-text">Reviews ({postEventReviews.length})</h2>
                            <div >
                                {
                                    postEventReviews.length === 0 ? <p className="text-muted">No reviews yet. Be the first to review!</p> :
                                        postEventReviews.map((review, index) => (
                                            <DisplayEventReview key={review.id ?? index} review={review} />
                                        ))
                                }
                            </div>
                            <button
                                onClick={() => {
                                    void openReviewFlow();
                                }}
                                className="w-full mt-4 px-4 py-2 border rounded-lg hover-bg-accent-soft font-semibold text-text"
                            >
                                Write a Review
                            </button>
                            {isReviewModalOpen &&
                                <ReviewModal
                                    isOpen={isReviewModalOpen}
                                    event={event}
                                    onClose={() => setIsReviewModalOpen(false)}
                                    onSubmit={async (reviews) => {
                                        if (!isSavedEvent) {
                                            const saveresponse = await fetch(`/api/users/saved-events/${event.id}`, {
                                                method: 'POST',
                                                headers: { 'Content-Type': 'application/json' },
                                                body: JSON.stringify({ saveToggle: true }),
                                            });
                                            const payload = await saveresponse.json();
                                            if (!saveresponse.ok) {
                                                throw new Error(payload?.error ?? 'Failed to save RSVP before review.');
                                            }
                                            setIsSavedEvent(true);
                                        }
                                        if (!event?.id) return;
                                        const response = await fetch(`/api/reviews/${event.id}`, {
                                            method: 'POST',
                                            headers: { 'Content-Type': 'application/json' },
                                            body: JSON.stringify({ content: reviews })
                                        });
                                        if (response.ok) {
                                            reloadEventPage();
                                            return;
                                        }

                                        const payload = await response.json();
                                        throw new Error(payload.error || 'Failed to submit review');
                                    }}
                                />
                            }
                            <AuthRequiredModal
                                isOpen={showAuthModal}
                                onClose={() => setShowAuthModal(false)}
                                message={`Please log in or sign up to submit a review for ${event.title}.`}
                            />
                            {attendanceConfirmError && !showAttendanceConfirmModal && (
                                <p role="alert" className="mt-3 text-sm text-red-500">{attendanceConfirmError}</p>
                            )}
                            {showAttendanceConfirmModal && (
                                <div
                                    className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 px-4 py-6"
                                    onClick={() => setShowAttendanceConfirmModal(false)}
                                >
                                    <div
                                        className="w-full max-w-md max-h-[85dvh] overflow-y-auto rounded-2xl border border-default bg-surface p-6 shadow-2xl"
                                        onClick={(modalEvent) => modalEvent.stopPropagation()}
                                        role="dialog"
                                        aria-modal="true"
                                        aria-label="Confirm attendance before writing review"
                                    >
                                        <h3 className="text-xl font-semibold text-text">Did you attend this event?</h3>
                                        <p className="mt-3 text-sm text-muted">
                                            This event has ended and you did not RSVP yet. Confirm that you attended before writing a review. Past attendance does not earn RSVP points.
                                        </p>
                                        <p className="mt-2 text-sm text-muted">
                                            Reviews earn points as usual.
                                        </p>

                                        {attendanceConfirmError && (
                                            <p className="mt-3 text-sm text-red-500">{attendanceConfirmError}</p>
                                        )}

                                        <div className="mt-6 flex flex-wrap justify-end gap-3">
                                            <button
                                                type="button"
                                                onClick={() => setShowAttendanceConfirmModal(false)}
                                                className="rounded-lg border border-default px-4 py-2 text-sm font-semibold text-text hover-bg-accent-soft"
                                                disabled={isConfirmingAttendance}
                                            >
                                                Cancel
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    void handleConfirmPastAttendance();
                                                }}
                                                className="btn-highlighted rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-60"
                                                disabled={isConfirmingAttendance}
                                            >
                                                {isConfirmingAttendance ? 'Confirming...' : 'Yes, I attended'}
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            )}
                            <ShareModal
                                isOpen={showShareModal}
                                onClose={() => setShowShareModal(false)}
                                entity="events"
                                entityId={event.id}
                                entityTitle={event.title}
                                eventStartAt={eventStartAt}
                            />
                        </div>

                        {/* Previous Event Review Groups */}
                        {previousReviewGroups.length > 0 && (
                            <div className="mt-6 space-y-4">
                                <h2 className="text-2xl font-bold text-text">Previous Reviews for Hosts and Venue</h2>
                                {previousReviewGroups.map((group) => (
                                    <section key={group.key} className="bg-surface rounded-lg p-6">
                                        <h3 className="mb-4 text-lg font-semibold text-text">{group.sourceLabel}</h3>
                                        <div className="space-y-4">
                                            <div className="flex items-center gap-2" aria-label={`Average rating ${group.averageRating.toFixed(1)} out of 5 from ${group.ratingCount} ratings`}>
                                                <div className="flex gap-1">
                                                    {[1, 2, 3, 4, 5].map((star) => (
                                                        <Star
                                                            key={star}
                                                            size={14}
                                                            className={star <= Math.round(group.averageRating) ? 'fill-yellow-400 text-yellow-400' : 'text-gray-300'}
                                                        />
                                                    ))}
                                                </div>
                                                <span className="text-sm text-muted">{group.averageRating.toFixed(1)} / 5 average from {group.ratingCount} ratings</span>
                                            </div>
                                            {group.textReviews.slice(0, 5).map((review, index) => (
                                                <blockquote key={`${review.eventId}-${review.createdAt}-${index}`} className="border-t border-default pt-4 first:border-0 first:pt-0">
                                                    <p className="text-text">&ldquo;{review.comment}&rdquo;</p>
                                                    <footer className="mt-2 flex flex-wrap items-center gap-x-2 text-sm text-muted">
                                                        <span>{review.username}</span>
                                                        <span aria-hidden="true">&middot;</span>
                                                        <Link href={`/events/${review.eventId}`} className="font-semibold text-accent hover:underline">
                                                            {review.eventName}
                                                        </Link>
                                                    </footer>
                                                </blockquote>
                                            ))}
                                        </div>
                                    </section>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* Right Column */}
                    <div>
                        <div className="space-y-6 lg:sticky lg:top-8">
                            <p className="hidden text-sm text-muted lg:block">
                                Submitted by:{' '}
                                <Link href={`/users/${creditedSubmitter.id}`} className="font-semibold text-text hover:underline">
                                    {creditedSubmitter.username}
                                </Link>
                            </p>
                            <div className="hidden rounded-2xl border border-cyan-300/35 bg-gradient-to-br from-cyan-50 via-surface to-amber-50 p-4 shadow-[0_12px_35px_rgba(8,145,178,0.14)] dark:from-cyan-500/10 dark:via-surface dark:to-amber-500/10 lg:block">
                                <div className="mb-3">
                                    <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-cyan-700 dark:text-cyan-300">{isPastEvent ? 'Who Attended' : 'Who\'s Going?'} ({rsvpUsers.length})</p>
                                </div>

                                {rsvpUsers.length === 0 ? (
                                    <p className="text-sm text-muted">{isPastEvent ? 'No one attended.' : 'No RSVPs yet.'}</p>
                                ) : (
                                    <div className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
                                        {rsvpUsers.map((rsvpUser) => {
                                            const displayName = rsvpUser.username;
                                            const avatarLetter = (displayName || 'U').charAt(0).toUpperCase();

                                            return (
                                                <Link
                                                    key={rsvpUser.userId}
                                                    href={`/users/${rsvpUser.userId}`}
                                                    className="group block rounded-lg border border-cyan-200/60 bg-bg/80 p-2.5 shadow-sm transition duration-300 hover:-translate-y-0.5 hover:border-cyan-400/70 hover:shadow-[0_10px_22px_rgba(8,145,178,0.18)] dark:bg-bg/75"
                                                >
                                                    <div className="flex items-center gap-2">
                                                        {rsvpUser.profilePicture ? (
                                                            <Image
                                                                src={rsvpUser.profilePicture}
                                                                alt={displayName}
                                                                width={30}
                                                                height={30}
                                                                className="h-[30px] w-[30px] rounded-full object-cover"
                                                            />
                                                        ) : (
                                                            <div className="flex h-[30px] w-[30px] items-center justify-center rounded-full bg-cyan-100 text-[11px] font-bold text-cyan-800 dark:bg-cyan-500/20 dark:text-cyan-200">
                                                                {avatarLetter}
                                                            </div>
                                                        )}

                                                        <div className="min-w-0 flex-1">
                                                            <div className="mt-1 flex min-h-[18px] items-center gap-1 overflow-hidden">
                                                                <p className="min-w-0 flex-shrink truncate text-xs font-semibold text-text">{displayName}</p>
                                                                <BadgeChipsInline badges={rsvpUser.badges} maxBadges={1} showNames={true} />
                                                            </div>
                                                        </div>
                                                    </div>
                                                </Link>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>

                            <div className="bg-surface rounded-lg p-6">
                                <h2 className="text-2xl text-text font-bold mb-4">Related Events</h2>
                                <div className="space-y-4">
                                    Coming soon... Building algorithm for related events.
                                    {/* {relatedEvents.map((relEvent) => (
                                        <RelatedEventCard key={relEvent.id} event={relEvent} />
                                    ))} */}
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
