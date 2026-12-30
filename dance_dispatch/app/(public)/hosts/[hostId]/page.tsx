'use client';

import { useState, useEffect } from 'react';
import { use } from 'react';
import Image from 'next/image';
import { Calendar, Globe, Star, Pencil, Check, X } from 'lucide-react';
import { SearchResult } from '@/app/components/EventCard';
import { Host } from '@/lib/utils';
import { SoundcloudPlayer } from '@/app/components/MediaPreviews';
import { FollowEntityButton } from '@/app/components/SaveEventButton';
import { useAuth } from '@/app/providers/AuthContext';
import { renderDescriptionWithLineBreaks } from '@/app/components/Components';
import { isUpcoming } from '@/lib/date-utils';
import { HOST_TYPES, type HostType } from '@/lib/host-types';
import { hostChipClass } from '@/app/components/HostChip';
import CommunityMediaGallery from '@/app/components/CommunityMediaGallery';
import PendingEditNotice from '@/app/components/PendingEditNotice';
import Link from 'next/link';

const chipPalette = [
    'bg-cyan-500/20 border-cyan-600/50 text-cyan-900 dark:border-cyan-400/50 dark:text-cyan-200',
    'bg-blue-500/20 border-blue-600/50 text-blue-900 dark:border-blue-400/50 dark:text-blue-200',
    'bg-emerald-500/20 border-emerald-600/50 text-emerald-900 dark:border-emerald-400/50 dark:text-emerald-200',
    'bg-amber-500/20 border-amber-600/50 text-amber-900 dark:border-amber-400/50 dark:text-amber-200',
    'bg-fuchsia-500/20 border-fuchsia-600/50 text-fuchsia-900 dark:border-fuchsia-400/50 dark:text-fuchsia-200',
    'bg-rose-500/20 border-rose-600/50 text-rose-900 dark:border-rose-400/50 dark:text-rose-200',
];

function chipColorFor(value: string, offset = 0): string {
    const normalized = value.trim().toLowerCase();
    let hash = 0;
    for (let i = 0; i < normalized.length; i += 1) {
        hash = ((hash << 5) - hash) + normalized.charCodeAt(i);
        hash |= 0;
    }

    const index = Math.abs(hash + offset) % chipPalette.length;
    return chipPalette[index];
}

function normalizeChipLabel(value: string): string {
    return value.trim().replace(/[\[\]']/g, '');
}


export default function HostPage({ params }: { params: Promise<{ hostId: string }> }) {
    const { hostId } = use(params);
    const [h, setHost] = useState<Host | null>(null);
    const [loading, setLoading] = useState(true);
    const [pastEvents, setPastEvents] = useState<any[]>([]);
    const [showAllPastEvents, setShowAllPastEvents] = useState(false);
    const [upcomingEvents, setUpcomingEvents] = useState<any[]>([]);
    const [similarHosts, setSimilarHosts] = useState<Host[]>([]);
    const [hostMedia, setHostMedia] = useState<any[]>([]);
    const [hostComments, setHostComments] = useState<any[]>([]);
    const [visibleCommentCount, setVisibleCommentCount] = useState(5);

    const { session } = useAuth();
    const isAuthenticated = !!session;

    const [editing, setEditing] = useState(false);
    const [editName, setEditName] = useState('');
    const [editBio, setEditBio] = useState('');
    const [editHostType, setEditHostType] = useState<HostType>('DJ');
    const [editGenre, setEditGenre] = useState('');
    const [saving, setSaving] = useState(false);
    const [saveError, setSaveError] = useState<string | null>(null);
    const [editNotice, setEditNotice] = useState<string | null>(null);
    const [pendingRefreshKey, setPendingRefreshKey] = useState(0);
    const [mediaType, setMediaType] = useState('soundcloud');
    const [mediaLink, setMediaLink] = useState('');
    const [mediaEmbedCode, setMediaEmbedCode] = useState('');
    const [mediaSaving, setMediaSaving] = useState(false);
    const [mediaError, setMediaError] = useState<string | null>(null);
    const [deletingMediaId, setDeletingMediaId] = useState<number | null>(null);
    const [editingMediaId, setEditingMediaId] = useState<number | null>(null);
    const [editMediaLink, setEditMediaLink] = useState('');
    const [editMediaEmbedCode, setEditMediaEmbedCode] = useState('');
    const [updatingMediaId, setUpdatingMediaId] = useState<number | null>(null);

    const startEditing = () => {
        if (!h) return;
        setEditName(h.name);
        setEditBio(h.bio ?? '');
        setEditHostType(h.host_type);
        setEditGenre(Array.isArray(h.genres) ? h.genres.join(', ') : '');
        setSaveError(null);
        setEditing(true);
    };

    const cancelEditing = () => {
        setEditing(false);
        setSaveError(null);
    };

    const saveMediaChanges = async (mediaId: number, link: string, embedCode: string) => {
        const response = await fetch(`/api/host-media/${hostId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mediaId, link, embed_code: embedCode }),
        });
        const data = await response.json().catch(() => null);
        if (!response.ok) {
            throw new Error(data?.error ?? 'Failed to update media');
        }

        return data;
    };

    const saveEdits = async () => {
        if (!h) return;
        setSaving(true);
        setSaveError(null);
        try {
            const genres = editGenre.split(',').map((g) => g.trim()).filter(Boolean);
            const pendingMediaLink = editMediaLink.trim();
            const pendingMediaEmbedCode = editMediaEmbedCode.trim();

            if (editingMediaId !== null && !pendingMediaLink && !pendingMediaEmbedCode) {
                throw new Error('Enter either a link or embed code for the media item.');
            }

            const changes: Record<string, unknown> = {};
            if (editName.trim() !== h.name) changes.name = editName;
            if (editBio.trim() !== (h.bio ?? '')) changes.bio = editBio;
            if (editHostType !== h.host_type) changes.host_type = editHostType;
            if (JSON.stringify(genres) !== JSON.stringify(h.genres ?? [])) changes.genres = genres;
            if (editingMediaId !== null) {
                changes.mediaEdit = { mediaId: editingMediaId, link: pendingMediaLink, embed_code: pendingMediaEmbedCode };
            }
            if (Object.keys(changes).length === 0) {
                setEditing(false);
                setEditNotice('No changes to submit.');
                return;
            }
            const res = await fetch(`/api/hosts/${hostId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(changes),
            });
            const data = await res.json().catch(() => null);
            if (!res.ok) {
                throw new Error(data?.error ?? 'Failed to submit changes');
            }

            if (editingMediaId !== null) {
                cancelEditingMedia();
            }
            setEditing(false);
            setEditNotice(data?.changed ? 'Changes submitted for approval.' : 'No changes to submit.');
            if (data?.changed) setPendingRefreshKey((key) => key + 1);
        } catch (error) {
            setSaveError(error instanceof Error ? error.message : 'Failed to save');
        } finally {
            setSaving(false);
        }
    };

    const uploadHostImageUrl = async () => {
        if (!isAuthenticated || !h?.id) {
            return;
        }

        const imageUrl = window.prompt('Enter image URL:');
        if (!imageUrl) {
            return;
        }

        try {
            const response = await fetch(`/api/hosts/${h.id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ photoUrl: imageUrl }),
            });

            if (!response.ok) {
                const data = await response.json().catch(() => ({}));
                throw new Error(data?.error ?? 'Failed to update host image');
            }

            const data = await response.json();
            setEditNotice(data?.changed ? 'Image submitted for approval.' : 'No changes to submit.');
            if (data?.changed) setPendingRefreshKey((key) => key + 1);
        } catch (error) {
            setSaveError(error instanceof Error ? error.message : 'Failed to update host image');
        }
    };

    const addHostMedia = async () => {
        if (!isAuthenticated) {
            return;
        }

        const trimmedLink = mediaLink.trim();
        const trimmedEmbedCode = mediaEmbedCode.trim();

        const trimmedType = mediaType.trim();

        if (!trimmedType) {
            setMediaError('Enter a media type.');
            return;
        }

        if (!trimmedLink && !trimmedEmbedCode) {
            setMediaError('Enter either a link or embed code.');
            return;
        }

        setMediaSaving(true);
        setMediaError(null);
        try {
            const response = await fetch(`/api/host-media/${hostId}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    type: trimmedType,
                    link: trimmedLink,
                    embed_code: trimmedEmbedCode,
                }),
            });

            const data = await response.json().catch(() => null);
            if (!response.ok) {
                throw new Error(data?.error ?? 'Failed to add media');
            }

            setMediaLink('');
            setMediaEmbedCode('');
            setEditNotice(data?.changed ? 'Media submitted for approval.' : 'No changes to submit.');
            if (data?.changed) setPendingRefreshKey((key) => key + 1);
        } catch (error) {
            setMediaError(error instanceof Error ? error.message : 'Failed to add media');
        } finally {
            setMediaSaving(false);
        }
    };

    const deleteHostMedia = async (mediaId: number) => {
        if (!isAuthenticated) {
            return;
        }

        setDeletingMediaId(mediaId);
        setMediaError(null);
        try {
            const response = await fetch(`/api/host-media/${hostId}?mediaId=${mediaId}`, {
                method: 'DELETE',
            });

            const payload = await response.json().catch(() => null);
            if (!response.ok) {
                throw new Error(payload?.error ?? 'Failed to delete media');
            }

            setEditNotice(payload?.changed ? 'Media removal submitted for approval.' : 'No changes to submit.');
            if (payload?.changed) setPendingRefreshKey((key) => key + 1);
        } catch (error) {
            setMediaError(error instanceof Error ? error.message : 'Failed to delete media');
        } finally {
            setDeletingMediaId(null);
        }
    };

    const startEditingMedia = (media: any) => {
        setEditingMediaId(Number(media.id));
        setEditMediaLink(media.link ?? '');
        setEditMediaEmbedCode(media.embed_code ?? '');
        setMediaError(null);
    };

    const cancelEditingMedia = () => {
        setEditingMediaId(null);
        setEditMediaLink('');
        setEditMediaEmbedCode('');
    };

    const updateHostMedia = async (mediaId: number) => {
        const link = editMediaLink.trim();
        const embedCode = editMediaEmbedCode.trim();
        if (!link && !embedCode) {
            setMediaError('Enter either a link or embed code.');
            return;
        }

        setUpdatingMediaId(mediaId);
        setMediaError(null);
        try {
            const result = await saveMediaChanges(mediaId, link, embedCode);
            cancelEditingMedia();
            setEditNotice(result?.changed ? 'Media changes submitted for approval.' : 'No changes to submit.');
            if (result?.changed) setPendingRefreshKey((key) => key + 1);
        } catch (error) {
            setMediaError(error instanceof Error ? error.message : 'Failed to update media');
        } finally {
            setUpdatingMediaId(null);
        }
    };

    useEffect(() => {
        const fetchHost = async () => {
            try {
                const res = await fetch(`/api/hosts/${hostId}`);
                const data = await res.json();
                setHost(data);
            } catch (error) {
                console.error('Failed to fetch host:', error);
            } finally {
                setLoading(false);
            }
        };
        fetchHost();
    }, [hostId]);

    useEffect(() => {
        const fetchHostMedia = async () => {
            try {
                const res = await fetch(`/api/host-media/${hostId}`);
                const data = await res.json();
                setHostMedia(data);
            } catch (error) {
                console.error('Failed to fetch host media:', error);
            }
        };
        fetchHostMedia();
    }, [hostId]);

    useEffect(() => {
        if (!hostId) return;
        const fetchEvents = async () => {
            const res = await fetch(`/api/events?onlyUpcoming=false&hostId=${encodeURIComponent(hostId)}`);
            const events = await res.json();
            const now = new Date();
            const past = events
                .filter((event: any) => !isUpcoming(event, now))
                .sort((a: any, b: any) => new Date(`${b.enddate} ${b.endtime}`).getTime() - new Date(`${a.enddate} ${a.endtime}`).getTime());
            const upcoming = events.filter((event: any) => isUpcoming(event, now));
            setPastEvents(past);
            setShowAllPastEvents(false);
            setUpcomingEvents(upcoming);
        };
        fetchEvents();
    }, [hostId]);

    useEffect(() => {
        if (!h) return;
        const fetchSimilarHosts = async () => {
            try {
                const genres = Array.isArray(h.genres) ? h.genres.join(',') : '';
                if (!genres) {
                    setSimilarHosts([]);
                    return;
                }
                const params = new URLSearchParams({ host_type: h.host_type, genres, exclude: hostId, limit: '5' });
                const res = await fetch(`/api/hosts?${params.toString()}`);
                const data = await res.json();
                setSimilarHosts(Array.isArray(data) ? data : []);
            } catch (error) {
                console.error('Failed to fetch similar hosts:', error);
            }
        };
        fetchSimilarHosts();
    }, [h, hostId]);

    useEffect(() => {
        if (!hostId) return;
        const fetchHostComments = async () => {
            try {
                const res = await fetch(`/api/hosts/${hostId}/comments`);
                if (!res.ok) throw new Error('Failed to fetch host comments');
                const data = await res.json();
                setHostComments(Array.isArray(data) ? data : []);
                setVisibleCommentCount(5);
            } catch (error) {
                console.error('Failed to fetch host comments:', error);
            }
        };
        fetchHostComments();
    }, [hostId]);

    const ratedComments = hostComments.filter((comment) => Number(comment?.rating) > 0);
    const ratingCount = ratedComments.length;
    const averageRating =
        ratingCount > 0
            ? ratedComments.reduce((sum, comment) => sum + Number(comment.rating), 0) / ratingCount
            : 0;
    const averageRatingDisplay = averageRating.toFixed(1);
    const roundedAverageStars = Math.round(averageRating);
    const textComments = hostComments
        .filter((comment) => Boolean(comment.comment?.trim()))
        .sort((first, second) => Date.parse(second.created_at) - Date.parse(first.created_at));

    if (loading) return <div className="p-8">Loading...</div>;
    if (!h) return <div className="p-8">Host not found</div>;

    return (
        <div className="min-h-screen bg-bg text-text">
            {editNotice && <p role="status" className="mx-auto max-w-6xl px-4 pt-4 text-sm text-text">{editNotice}</p>}
            <PendingEditNotice kind="host" id={hostId} refreshKey={pendingRefreshKey} />
            <div className="relative h-96 bg-bg">
                <Image
                    src={h.photoUrl?.trim() || '/images/default_hosts.jpg'}
                    alt={h.name}
                    fill
                    className="object-cover"
                    loading="eager"
                    priority
                />
                {isAuthenticated && (
                    <button
                        type="button"
                        className="absolute top-4 left-4 z-10 rounded-lg bg-black/40 px-3 py-2 text-sm font-semibold text-white transition hover:bg-black/75"
                        onClick={uploadHostImageUrl}
                    >
                        Upload Image URL
                    </button>
                )}
            </div>

            <div className="max-w-6xl mx-auto px-4 py-8">
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                    <div className="lg:col-span-2">
                        <section className="bg-surface rounded-lg p-6 mb-6">
                            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                                <div className="flex w-full min-w-0 flex-1 flex-col items-start gap-2">
                                    {editing ? (
                                        <div className="flex flex-col gap-2 w-full">
                                            <label className="text-sm text-muted">Host type</label>
                                            <select
                                                className="bg-bg text-text border border-default rounded p-2 w-full"
                                                value={editHostType}
                                                onChange={(e) => setEditHostType(e.target.value as HostType)}
                                            >
                                                {HOST_TYPES.map((type) => (
                                                    <option key={type} value={type}>{type}</option>
                                                ))}
                                            </select>

                                            <input
                                                className="text-4xl text-text font-bold bg-bg border border-default rounded p-2 w-full"
                                                value={editName}
                                                onChange={(e) => setEditName(e.target.value)}
                                            />

                                            <label className="text-sm text-muted mt-1">Genres (comma-separated)</label>
                                            <input
                                                className="bg-bg text-text border border-default rounded p-2 w-full"
                                                value={editGenre}
                                                onChange={(e) => setEditGenre(e.target.value)}
                                            />
                                        </div>
                                    ) : (
                                        <div className="flex w-full min-w-0 flex-col gap-2">
                                            <div>
                                                <span className={`inline-block rounded-md px-2.5 py-1 text-xs font-semibold ${hostChipClass(h.host_type)}`}>
                                                    {h.host_type}
                                                </span>
                                            </div>
                                            <h1 className="break-words text-4xl text-text font-bold">{h.name}</h1>
                                            {Array.isArray(h.genres) && h.genres.length > 0 && (
                                                <div className="mt-3 w-full min-w-0">
                                                    <div className="flex flex-wrap gap-2 pb-1">
                                                        {h.genres.map((genre) => {
                                                            const label = normalizeChipLabel(genre);
                                                            return (
                                                                <span
                                                                    key={`genre-${genre}`}
                                                                    className={`rounded-md border px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${chipColorFor(label, 17)}`}
                                                                >
                                                                    {label}
                                                                </span>
                                                            );
                                                        })}
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                                <div className="flex shrink-0 items-center gap-2 self-start sm:self-auto">
                                    <FollowEntityButton entity="hosts" entityId={h.id} />
                                    {isAuthenticated && (
                                        <button onClick={startEditing} className="p-2 rounded border border-default hover:border-accent transition" title="Edit">
                                            <Pencil className="w-4 h-4" />
                                        </button>
                                    )}
                                    {editing && (
                                        <>
                                            <button onClick={saveEdits} disabled={saving} className="p-2 rounded border border-green-500 text-green-500 hover:bg-green-500 hover:text-white transition" title="Save">
                                                <Check className="w-4 h-4" />
                                            </button>
                                            <button onClick={cancelEditing} className="p-2 rounded border border-red-500 text-red-500 hover:bg-red-500 hover:text-white transition" title="Cancel">
                                                <X className="w-4 h-4" />
                                            </button>
                                        </>
                                    )}
                                </div>
                            </div>
                            {saveError && <p className="text-red-500 text-sm mt-2">{saveError}</p>}
                        </section>

                        {(h.bio || editing) && (
                            <section className="mb-8 bg-surface p-6 rounded-lg">
                                <h2 className="font-semibold text-text text-lg mb-4">About</h2>
                                {editing ? (
                                    <textarea
                                        className="w-full bg-bg text-text border border-default rounded p-2 resize-none"
                                        rows={4}
                                        value={editBio}
                                        onChange={(e) => setEditBio(e.target.value)}
                                    />
                                ) : (
                                    <p className="text-text">{renderDescriptionWithLineBreaks(h.bio)}</p>
                                )}

                            </section>
                        )}


                        <CommunityMediaGallery
                            items={hostComments.flatMap((comment) =>
                                (comment.mediaPaths ?? []).map((path: string) => ({ path, eventId: comment.event_id, eventName: comment.eventName }))
                            )}
                        />


                        <section className="mb-8 bg-surface p-6 rounded-lg">
                            <div className="flex items-center gap-2 mb-4">
                                <Globe className="w-5 h-5" />
                                <h2 className="font-semibold text-text text-lg">Links & Mixes</h2>
                            </div>

                            {isAuthenticated && editing && (
                                <div className="mb-6 rounded-lg border border-default p-4 space-y-3">
                                    <h3 className="text-sm font-semibold text-text">Add Media</h3>
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                        <label className="flex flex-col gap-1">
                                            <span className="text-xs text-muted">Type</span>
                                            <input
                                                type="text"
                                                className="bg-bg text-text border border-default rounded p-2"
                                                placeholder="e.g. soundcloud, youtube, bandcamp"
                                                value={mediaType}
                                                onChange={(e) => setMediaType(e.target.value)}
                                            />
                                        </label>

                                        <label className="flex flex-col gap-1 md:col-span-1">
                                            <span className="text-xs text-muted">External Link</span>
                                            <input
                                                type="url"
                                                placeholder="https://..."
                                                className="bg-bg text-text border border-default rounded p-2"
                                                value={mediaLink}
                                                onChange={(e) => setMediaLink(e.target.value)}
                                            />
                                        </label>
                                    </div>

                                    <label className="flex flex-col gap-1">
                                        <span className="text-xs text-muted">Embed Code (optional)</span>
                                        <textarea
                                            rows={3}
                                            className="bg-bg text-text border border-default rounded p-2 resize-y"
                                            placeholder="<iframe ...></iframe>"
                                            value={mediaEmbedCode}
                                            onChange={(e) => setMediaEmbedCode(e.target.value)}
                                        />
                                    </label>

                                    <div className="flex items-center gap-3">
                                        <button
                                            type="button"
                                            className="rounded-lg border border-default px-4 py-2 text-sm font-semibold text-text transition hover:border-accent disabled:opacity-60"
                                            onClick={addHostMedia}
                                            disabled={mediaSaving}
                                        >
                                            {mediaSaving ? 'Saving...' : 'Add Media'}
                                        </button>
                                        {mediaError && <p className="text-sm text-red-500">{mediaError}</p>}
                                    </div>
                                </div>
                            )}

                            {hostMedia.length > 0 ? (
                                <div className="space-y-4">
                                    {hostMedia.map((media, index) => (
                                        <div key={media.id ?? `${media.type}-${index}`} className="rounded-lg border border-default p-4 space-y-3">
                                            <div className="flex items-center justify-between gap-3">
                                                <h3 className="text-base font-semibold capitalize">{media.type || 'Link'}</h3>
                                                {editing && Number.isFinite(Number(media.id)) && (
                                                    <div className="flex items-center gap-2">
                                                        {editingMediaId !== Number(media.id) && (
                                                            <button
                                                                type="button"
                                                                className="rounded-lg border border-default px-3 py-1 text-xs font-semibold text-text transition hover:border-accent"
                                                                onClick={() => startEditingMedia(media)}
                                                            >
                                                                Edit
                                                            </button>
                                                        )}
                                                        <button
                                                            type="button"
                                                            className="rounded-lg border border-red-500 px-3 py-1 text-xs font-semibold text-red-500 transition hover:bg-red-500 hover:text-white disabled:opacity-60"
                                                            onClick={() => {
                                                                void deleteHostMedia(Number(media.id));
                                                            }}
                                                            disabled={deletingMediaId === Number(media.id) || updatingMediaId === Number(media.id)}
                                                        >
                                                            {deletingMediaId === Number(media.id) ? 'Deleting...' : 'Delete'}
                                                        </button>
                                                    </div>
                                                )}
                                            </div>
                                            {editingMediaId === Number(media.id) ? (
                                                <div className="space-y-3">
                                                    <label className="flex flex-col gap-1">
                                                        <span className="text-xs text-muted">External Link</span>
                                                        <input
                                                            type="url"
                                                            className="w-full bg-bg text-text border border-default rounded p-2"
                                                            value={editMediaLink}
                                                            onChange={(event) => setEditMediaLink(event.target.value)}
                                                        />
                                                    </label>
                                                    <label className="flex flex-col gap-1">
                                                        <span className="text-xs text-muted">Embed Code</span>
                                                        <textarea
                                                            rows={3}
                                                            className="w-full bg-bg text-text border border-default rounded p-2 resize-y"
                                                            value={editMediaEmbedCode}
                                                            onChange={(event) => setEditMediaEmbedCode(event.target.value)}
                                                        />
                                                    </label>
                                                    <div className="flex flex-wrap gap-2">
                                                        <button
                                                            type="button"
                                                            className="rounded-lg border border-accent px-3 py-1 text-sm font-semibold text-text transition hover:bg-accent disabled:opacity-60"
                                                            onClick={() => void updateHostMedia(Number(media.id))}
                                                            disabled={updatingMediaId === Number(media.id)}
                                                        >
                                                            {updatingMediaId === Number(media.id) ? 'Saving...' : 'Save'}
                                                        </button>
                                                        <button type="button" className="rounded-lg border border-default px-3 py-1 text-sm font-semibold text-text" onClick={cancelEditingMedia}>
                                                            Cancel
                                                        </button>
                                                    </div>
                                                </div>
                                            ) : (
                                                <>
                                                    {media.link && (
                                                        <a
                                                            href={media.link}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            className="text-sm text-blue-400 underline break-all"
                                                        >
                                                            {media.link}
                                                        </a>
                                                    )}
                                                    {media.embed_code && <SoundcloudPlayer embedCode={media.embed_code} />}
                                                </>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <p className="text-sm text-muted">No media links yet.</p>
                            )}
                        </section>

                        <div className="grid md:grid-cols-2 gap-8 mb-8">
                            <section className="bg-surface p-6 rounded-lg">
                                <div className="flex items-center gap-2 mb-4">
                                    <Calendar className="w-6 h-6 text-purple-500" />
                                    <h2 className="font-semibold text-text text-lg">Upcoming Events</h2>
                                </div>
                                <div className="space-y-3">
                                    {upcomingEvents.map((event, index) => (
                                        <SearchResult key={`${event.id}-${index}`} header={event.title} subheader={event.description} date={event.startdate + " " + event.starttime} price={event.price} location={event.location} img={event.imageurl} entityId={event.id} entity="events" event={event} />
                                    ))}
                                </div>
                            </section>

                            <section className="bg-surface p-6 rounded-lg">
                                <h2 className="font-semibold text-text text-lg mb-4">Recent Events</h2>
                                <div className="space-y-3">
                                    {(showAllPastEvents ? pastEvents : pastEvents.slice(0, 3)).map((event, index) => (
                                        <SearchResult key={`${event.id}-${index}`} header={event.title} subheader={event.description} date={event.startdate + " " + event.starttime} price={event.price} location={event.location} img={event.imageurl} entityId={event.id} entity="events" event={event} />
                                    ))}
                                    {!showAllPastEvents && pastEvents.length > 5 && (
                                        <button type="button" onClick={() => setShowAllPastEvents(true)}
                                            className="rounded-full border border-default px-4 py-2 text-sm font-semibold text-text hover:bg-bg">
                                            See more
                                        </button>
                                    )}
                                </div>
                            </section>
                        </div>

                        {(textComments.length > 0 || ratingCount > 0) && (
                            <section className="bg-surface rounded-lg p-6 mb-6">
                                <p className="text-lg text-text font-bold mb-6">Previous Reviews</p>
                                {ratingCount > 0 && (
                                    <div className="flex items-center gap-3">
                                        <h2 className="font-semibold text-text text-lg mb-4">Reviews &amp; Comments</h2>
                                        <div className="mb-5 rounded-lg border border-default p-4">
                                            <p className="text-sm text-muted mb-2">Aggregate Rating</p>
                                            <div className="flex gap-1">
                                                {[1, 2, 3, 4, 5].map((star) => (
                                                    <Star key={star} size={18} className={star <= roundedAverageStars ? 'fill-yellow-400 text-yellow-400' : 'text-gray-300'} />
                                                ))}
                                            </div>
                                            <p className="text-sm text-text">
                                                {averageRatingDisplay} out of 5 ({ratingCount} rating{ratingCount === 1 ? '' : 's'})
                                            </p>
                                        </div>
                                    </div>

                                )}
                                <div className="space-y-3">
                                    {textComments.length > 0 && (
                                        textComments.slice(0, visibleCommentCount).map((comment, index) => (
                                            <blockquote key={`${comment.event_id}-${comment.created_at}-${index}`} className="rounded-lg border border-default p-4">
                                                <p className="text-sm text-text">&ldquo;{comment.comment}&rdquo;</p>
                                                <footer className="mt-2 flex flex-wrap items-center gap-x-2 text-sm text-muted">
                                                    <span>{comment.username}</span>
                                                    <span aria-hidden="true">&middot;</span>
                                                    <time dateTime={comment.created_at}>
                                                        {new Date(comment.created_at).toLocaleDateString()}
                                                    </time>
                                                    <span aria-hidden="true">&middot;</span>
                                                    <Link href={`/events/${comment.event_id}`} className="font-semibold text-accent hover:underline">
                                                        {comment.eventName}
                                                    </Link>
                                                </footer>
                                            </blockquote>
                                        ))
                                    )}
                                    {visibleCommentCount < textComments.length && (
                                        <button type="button" onClick={() => setVisibleCommentCount((count) => count + 10)}
                                            className="rounded-full border border-default px-4 py-2 text-sm font-semibold text-text hover:bg-bg">
                                            See more
                                        </button>
                                    )}
                                </div>
                            </section>
                        )}
                    </div>

                    <div>
                        <section className="bg-surface p-6 rounded-lg sticky top-4">
                            <h2 className="font-semibold text-text text-lg mb-4">You might be interested in...</h2>
                            <div className="space-y-4">
                                {similarHosts.map((h) => (
                                    <a key={h.id} href={`/hosts/${h.id}`} className="block hover-bg-accent-soft p-3 rounded border border-default hover:border-accent transition">
                                        <p className="font-medium text-text">{h.name}</p>
                                        <p className="text-sm text-muted">{[h.host_type, ...(h.genres ?? [])].filter(Boolean).join(', ')}</p>
                                    </a>
                                ))}
                            </div>
                        </section>
                    </div>
                </div>
            </div>
        </div>
    );
}