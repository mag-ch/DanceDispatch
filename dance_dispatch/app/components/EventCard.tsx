import React from 'react';
import { processUrl, resolveServerImageUrl } from '@/lib/utils'
import type { Event } from '@/lib/utils'
import { formatDateOnly } from '@/lib/date-utils';
import { isPastEvent } from '@/lib/event-attendance';
import { FollowEntityButton, SaveEventButton } from './SaveEventButton';
import CustomLink from './CustomLink';
import { EventBanner } from './EventBanner';
import Thumbnail from './Thumbnail';
import styles from '@/app/styles/eventcard.module.css'; // changed from './eventcard.css'
import UserBadgesInline, { BadgeChipsInline } from './UserBadgesInline';

interface EventCardProps {
    event: Event;
}

type CompactBadge = {
    id: string;
    code: string;
    name: string;
    icon: string | null;
    tier: 'bronze' | 'silver' | 'gold' | 'platinum';
    sortOrder: number;
    unlockedAt: string;
};

interface SearchResultProps {
    header: string;
    subheader: string;
    date?: string;
    price?: number;
    location?: string;
    img?: string;
    entityId?: string;
    entity?: string;
    badgeUserId?: string;
    topBadges?: CompactBadge[];
    event?: Pick<Event, 'startdate' | 'starttime' | 'enddate' | 'endtime'>;
    showActions?: boolean;
}

const formatEventDate = (dateString: string) => {
    const [year, month, day] = dateString.split('-').map(Number);
    const date = new Date(year, month - 1, day);

    return new Intl.DateTimeFormat('en-US', {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
    }).format(date);
};

const formatEventTime = (timeString: string) => {
    const [hours, minutes] = timeString.split(':').map(Number);
    const date = new Date(2000, 0, 1, hours, minutes);

    return new Intl.DateTimeFormat('en-US', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
    }).format(date);
};


export const SearchResult: React.FC<SearchResultProps> = ({
    header,
    subheader,
    date,
    price,
    location,
    img,
    entityId,
    entity,
    badgeUserId,
    topBadges,
    event,
    showActions = false,
}) => {
    const formatDate = (date: string) => {
        return new Intl.DateTimeFormat('en-US', {
            month: 'short',
            day: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: true,
        }).format(new Date(date));
    };
    const route = entity && entityId ? `/${entity}/${entityId}` : undefined;

    const hasPreloadedBadges = Array.isArray(topBadges) && topBadges.length > 0;

    const renderTopBadges = () => hasPreloadedBadges
        ? <BadgeChipsInline badges={topBadges} maxBadges={2} className="ml-1" showNames />
        : null;

    return (
        <div className={styles.searchRow}>
            <CustomLink href={route || '#'} className={styles.searchLink}>
                <div className={styles.avatarWrap}>
                    <Thumbnail
                        src={img || `/images/default_${entity}.jpg`}
                        alt={header}
                        className={styles.avatarImg}
                        width={40}
                        height={40}
                        sizes="40px"
                    />
                </div>
                <div className={styles.searchText}>
                    <h4 className={styles.searchTitle}>
                        {header}
                        {entity === 'users' && (hasPreloadedBadges ? renderTopBadges() : <UserBadgesInline userId={badgeUserId ?? entityId} maxBadges={1} />)}
                    </h4>                    <p className={styles.searchSub}>
                        {subheader ? (subheader.length > 50 ? subheader.substring(0, 50) + '...' : subheader) : ''}
                    </p>
                    <div className={styles.searchMeta}>
                        {date && <span>{formatDate(date)}</span>}
                        {price && <span>${price}</span>}
                        {location && <span>{location}</span>}
                    </div>
                </div>
            </CustomLink>
            {showActions && entityId && entity === 'events' && event && (
                <div className={styles.searchAction}>
                    <SaveEventButton eventId={entityId} showLabel />
                </div>
            )}
            {showActions && entityId && (entity === 'hosts' || entity === 'venues' || entity === 'users') && (
                <div className={styles.searchAction}>
                    <FollowEntityButton entity={entity} entityId={entityId} compact />
                </div>
            )}
        </div>
    );
};



export const RelatedEventCard: React.FC<EventCardProps> = async ({ event }) => {
    const defaultThumbnail = await resolveServerImageUrl(event.imageurl, `/images/default_events.jpg`);
    return (

        <CustomLink href={`/events/${event.id}`} className={styles.card}>
            <Thumbnail src={defaultThumbnail} alt={event.title} className={styles.imageSm} width={384} height={128} sizes="(min-width: 768px) 33vw, 100vw" />
            <div className={styles.content}>
                <h3 className={styles.titleMd}>{event.title}</h3>
                <p className={styles.description}>
                    {formatDateOnly(event.startdate, event.starttime)} @ {event.location ?? ""}
                </p>
            </div>
        </CustomLink>
    );
}

export const EventCard: React.FC<EventCardProps> = async ({ event }) => {
    const defaultThumbnail = await resolveServerImageUrl(event.imageurl, `/images/default_events.jpg`);

    const extLink = event.externallink ?? undefined;
    const hasEnded = isPastEvent(event);
    const hostGenres = Array.from(new Set((event.hostGenres ?? []).map((genre) => String(genre).trim()).filter(Boolean)));

    const truncateDescription = (text: string, maxLength: number = 100) => {
        return text.length > maxLength ? `${text.substring(0, maxLength)}...` : text;
    };

    return (
        <>
        <div className={styles.mobileOnly}>
            <EventCardCompactView event={event} thumbnail={defaultThumbnail} genres={hostGenres} />
        </div>
        <div className={`${styles.card} ${styles.desktopOnly}`}>
            <CustomLink href={`/events/${event.id}`} className={styles.cardLink}>
                <div className={styles.imageWrap}>
                    <Thumbnail src={defaultThumbnail} alt={event.title} className={styles.imageLg} width={384} height={192} sizes="(min-width: 768px) 33vw, 100vw" />
                    {hostGenres.length > 0 && (
                        <div className={styles.genreOverlay}>
                            <div className={styles.genreRow}>
                                {hostGenres.map((genre) => (
                                    <span key={genre} className={styles.genreChip}>{genre}</span>
                                ))}
                            </div>
                        </div>
                    )}
                    <div className={styles.saveOverlay}>
                        <SaveEventButton eventId={event.id} />
                    </div>
                </div>
                <EventBanner banner={event.banner} note={event.bannerNote} />
                <div className={styles.content}>
                    <h3 className={styles.titleLg}>{event.title}</h3>
                    <p className={styles.description}>
                        {event.description ? truncateDescription(event.description) : ""}
                    </p>
                    <div className={styles.metaList}>
                        <div className={styles.metaRow}>
                            <span className={styles.metaLabel}>Date:</span>
                            {formatEventDate(event.startdate)}
                        </div>
                        <div className={styles.metaRow}>
                            <span className={styles.metaLabel}>Time:</span>
                            {formatEventTime(event.starttime)} - {formatEventTime(event.endtime)}
                        </div>
                        <div className={styles.metaRow}>
                            <span className={styles.metaLabel}>Location:</span>
                            {event.location}
                        </div>
                        {event.price !== undefined && (
                            <div className={styles.metaRow}>
                                <span className={styles.metaLabel}>Price:</span>${event.price}
                            </div>
                        )}
                    </div>
                </div>
            </CustomLink>

            {hasEnded ? (
                <CustomLink
                    href={`/events/${event.id}?showReviewModal=true`}
                    className={styles.ticketLink}
                >
                    <span className={styles.metaLabel}>Log Your Experience</span>
                </CustomLink>
            ) : extLink && (
                <CustomLink
                    href={extLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={styles.ticketLink}
                >
                    <span className={styles.metaLabel}>Get Tickets →</span>
                </CustomLink>
            )}
        </div>
        </>
    );
};

const formatCompactDate = (dateString: string) => {
    const [year, month, day] = dateString.split('-').map(Number);
    return new Intl.DateTimeFormat('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
    }).format(new Date(year, month - 1, day));
};

// Condensed horizontal card shown only on mobile widths (see EventCard).
const EventCardCompactView: React.FC<{
    event: Event;
    thumbnail: string;
    genres: string[];
}> = ({ event, thumbnail, genres }) => (
    <div className="overflow-hidden rounded-lg">
    <EventBanner banner={event.banner} note={event.bannerNote} />
    <div className={styles.compactCard}>
        <CustomLink href={`/events/${event.id}`} className={styles.compactLink}>
            <Thumbnail src={thumbnail} alt={event.title} className={styles.compactImage} width={96} height={96} sizes="96px" />
            <div className={styles.compactBody}>
                <h3 className={styles.compactTitle}>{event.title}</h3>
                <p className={styles.compactMeta}>
                    {formatCompactDate(event.startdate)} · {formatEventTime(event.starttime)} – {formatEventTime(event.endtime)}
                    {event.location ? ` · ${event.location}` : ''}
                </p>
                <div className={styles.compactFooter}>
                    {event.price !== undefined && event.price !== null && (
                        <span className={styles.compactPrice}>${event.price}</span>
                    )}
                    {genres[0] && <span className={styles.compactChip}>{genres[0]}</span>}
                </div>
            </div>
        </CustomLink>
        <div className={styles.compactSave}>
            <SaveEventButton eventId={event.id} />
        </div>
    </div>
    </div>
);


// add venue info table and info display
// add host soundclod/spotify links
// fix review display format, make private comments visible only to followers
// user profile page