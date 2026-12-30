import { Event } from '@/lib/utils';
import { getAllFollowedVenues, getAllFollowedHosts, getAllFollowedUsers, getUserById, checkNewUserMissions, getUserReviews, getHosts } from '@/lib/utils_supabase_server';
import { requireAuth } from '@/lib/auth-helpers';
import { isApprovalAdmin } from '@/lib/approval-admin';
import { getSavedEventsForUserServer, getTopBadgesForUsers, getUserPointsSummary } from '@/lib/server_utils';
import { SearchResult } from '@/app/components/EventCard';
import BadgeShowcase from './BadgeShowcase';
import Link from 'next/link';
import ProfilePictureEditor from './ProfilePictureEditor';
import ExplorerBadgeModal from './ExplorerBadgeModal';
import { DisplayEventReview } from '@/app/components/EventReview';
import ExpandableList from '@/app/components/ExpandableList';
import CollapsedSectionModal from '@/app/components/CollapsedSectionModal';
import NotificationSubscriptionToggle from './NotificationSubscriptionToggle';
import MakePartyPlanButton from './MakePartyPlanButton';
import BlockedUsers from './BlockedUsers';
import ProfileEditor from './ProfileEditor';
import AllTimeEventRankingsButton, { type AllTimeEventRanking } from './AllTimeEventRankingsButton';
import { EventRankingModal, type ModalComparison, type ModalEvent } from '@/app/components/EventRankings/EventRankingModal';
import { getAllEventComparisons, getAllSkippedEventComparisons } from '@/lib/event-comparisons-server';
import { rankEvents } from '@/lib/event-rankings';
// import AdminInviteCodePanel from './AdminInviteCodePanel';


import { PUSH_TEST_USER_ID } from '@/lib/push-notification-constants';

export default async function ProfilePage() {
    const user = await requireAuth();
    // Fetch all necessary data in parallel from public.profiles
    const userdata = await getUserById(user.id);
    const displayName = userdata?.full_name || userdata?.username || user.email || 'User';
    
    const [followedVenues, favoriteDJs, followedUsers, upcomingEvents, pastEvents, userReviews, missionStatus, pointsSummary, hosts, eventComparisons, skippedEventComparisons, approvalAdmin] = await Promise.all([
        getAllFollowedVenues(user.id),
        getAllFollowedHosts(user.id),
        getAllFollowedUsers(user.id),
        getSavedEventsForUserServer(user.id, 'upcoming'),
        getSavedEventsForUserServer(user.id, 'past'),
        getUserReviews(user.id, true),
        checkNewUserMissions(user.id),
        getUserPointsSummary(user.id),
        getHosts(),
        getAllEventComparisons(user.id),
        getAllSkippedEventComparisons(user.id),
        isApprovalAdmin(user.id),
    ]);

    const followedUserBadgeMap = await getTopBadgesForUsers(
        followedUsers.map((follow: any) => String(follow.id)).filter(Boolean),
        1,
    );

    const partiesAttendedTotal = pastEvents.length;
    const memberSince = new Date(user.created_at);
    const now = new Date();
    const monthsActive = Math.max(
        1,
        (now.getFullYear() - memberSince.getFullYear()) * 12 + (now.getMonth() - memberSince.getMonth()) + 1
    );
    const averageEventsPerMonth = partiesAttendedTotal / monthsActive;

    const totalMoneySpent = pastEvents.reduce((sum, event) => {
        const rawPrice = (event as Event).price;
        const normalizedPrice =
            typeof rawPrice === 'number'
                ? rawPrice
                : Number(String(rawPrice ?? '').replace(/[^0-9.-]/g, ''));
        if (!Number.isFinite(normalizedPrice) || normalizedPrice < 0) {
            return sum;
        }
        return sum + normalizedPrice;
    }, 0);

    const venueVisitCounts = pastEvents.reduce<Record<string, number>>((acc, event) => {
        const venueName = String((event as Event).location ?? '').trim() || 'Unknown Venue';
        acc[venueName] = (acc[venueName] ?? 0) + 1;
        return acc;
    }, {});

    const topVisitedVenues = Object.entries(venueVisitCounts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3);

    const moneyFormatter = new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: 'USD',
        maximumFractionDigits: 2,
    });

    // Most recent past events first, so "see more" reveals older history
    const sortedPastEvents = [...pastEvents].sort((a: Event, b: Event) => {
        const aTime = new Date(`${a.startdate ?? ''} ${a.starttime ?? ''}`).getTime();
        const bTime = new Date(`${b.startdate ?? ''} ${b.starttime ?? ''}`).getTime();
        return (Number.isFinite(bTime) ? bTime : 0) - (Number.isFinite(aTime) ? aTime : 0);
    });

    const modalEvents: ModalEvent[] = pastEvents.map((event) => ({
        id: String(event.id),
        title: event.title,
        subtitle: event.location || 'Unknown Venue',
        date: event.startdate,
        imageUrl: event.imageurl || undefined,
    }));
    const modalEventsById = new Map(modalEvents.map((event) => [event.id, event]));
    const modalComparisons: ModalComparison[] = eventComparisons.flatMap((comparison) => {
        const eventA = modalEventsById.get(comparison.eventAId);
        const eventB = modalEventsById.get(comparison.eventBId);
        return eventA && eventB ? [{ id: comparison.id, eventA, eventB, winnerId: comparison.winnerId }] : [];
    });
    const eventRanking = rankEvents(
        modalEvents.map((event) => event.id),
        eventComparisons,
        undefined,
        skippedEventComparisons,
    );
    const allTimeEventRankings: AllTimeEventRanking[] = eventRanking.rankings
        .map(({ eventId, wins, losses, score, rank }) => {
            const event = modalEventsById.get(eventId)!;
            return {
                eventId,
                title: event.title,
                subtitle: event.subtitle,
                date: event.date,
                imageUrl: event.imageUrl,
                wins,
                losses,
                score,
                rank,
            };
        });

    // Pre-render item lists so they can be handed to client components as children
    const followedUserItems = (showActions: boolean) => followedUsers.map((follow: any) => (
        <SearchResult
            key={follow.id}
            header={follow.username}
            img={follow.profile_picture}
            subheader={follow.full_name}
            entityId={follow.id}
            entity="users"
            badgeUserId={follow.id}
            topBadges={followedUserBadgeMap[String(follow.id)] ?? []}
            showActions={showActions}
        />
    ));

    const followedVenueItems = (showActions: boolean) => followedVenues.map((venue: any, index: number) => (
        <SearchResult
            key={`${venue.id}-${index}`}
            header={venue.name}
            subheader={venue.description}
            location={venue.address}
            img={venue.photourls}
            entityId={venue.id}
            entity="venues"
            showActions={showActions}
        />
    ));

    const favoriteDJItems = (showActions: boolean) => favoriteDJs.map((host: any, index: number) => (
        <SearchResult
            key={`${host.id}-${index}`}
            header={host.name}
            subheader={[host.host_type, ...(host.genres ?? [])].filter(Boolean).join(', ')}
            location={host.address}
            img={host.photoUrl}
            entityId={host.id}
            entity="hosts"
            showActions={showActions}
        />
    ));

    const pastEventItems = sortedPastEvents.map((event: Event, index: number) => (
        <SearchResult
            key={`${event.id}-${index}`}
            header={event.title}
            subheader={event.description}
            date={event.startdate + " " + event.starttime}
            price={event.price}
            location={event.location}
            img={event.imageurl}
            entityId={event.id}
            entity="events"
            event={event}
        />
    ));

    const reviewItems = userReviews.map((review, index) => (
        <div
            key={index}
            className="[&_.aspect-square]:!max-w-[160px] [&_.aspect-square]:!max-h-[160px] [&_.aspect-square_img]:!object-cover [&_.aspect-square_video]:!object-cover"
        >
            <DisplayEventReview review={review} />
        </div>
    ));

    return (
        <div className="container mx-auto px-4 py-8">
            <h1 className="text-3xl font-bold mb-8 text-text">My Profile</h1>

            <div className="mb-8 flex flex-col md:flex-row gap-6 items-stretch">
                <div className=" text-text rounded-lg p-6 flex items-center justify-center">
                    <ProfilePictureEditor
                        initialImageUrl={userdata?.profile_picture ?? null}
                        displayName={displayName}
                    />
                </div>

                <section className="bg-surface text-text rounded-lg p-6 flex-1">
                    <ProfileEditor fullName={userdata?.full_name ?? ''} username={userdata?.username ?? ''} email={user.email ?? ''}
                        bio={userdata?.bio ?? ''} genres={userdata?.genres ?? []}
                        genreOptions={Array.from(new Set(hosts.flatMap((host) => host.genres ?? [])))}
                        memberSince={new Date(user.created_at).toLocaleDateString()}
                        usernameBadge={<BadgeShowcase userId={user.id} />} />
                    <NotificationSubscriptionToggle />
                </section>
                {(user.id === PUSH_TEST_USER_ID || approvalAdmin) && (
                    <div className="flex flex-col gap-3 self-start md:w-56 md:shrink-0">
                        {user.id === PUSH_TEST_USER_ID && (
                        <Link href="/push-announcements" className="inline-flex items-center justify-center rounded border border-default px-3 py-2 text-center text-sm font-semibold text-text transition hover:border-accent">
                            Send push announcement
                        </Link>
                        )}
                        {approvalAdmin && (
                        <Link href="/approval-log" className="inline-flex items-center justify-center rounded border border-default px-3 py-2 text-center text-sm font-semibold text-text transition hover:border-accent">
                            Approval Log
                        </Link>
                        )}
                        {user.id === PUSH_TEST_USER_ID && (
                        <Link href="/event-banners" className="inline-flex items-center justify-center rounded border border-default px-3 py-2 text-center text-sm font-semibold text-text transition hover:border-accent">
                            Event banners
                        </Link>
                        )}
                    </div>
                )}
            </div>

            {/* Invite-code panel temporarily disabled.
            {userIsAdmin && <AdminInviteCodePanel />}
            */}

            {/* {missionStatus.allComplete && (
                <section className="mb-8">
                    <h2 className="text-2xl font-semibold mb-4 text-text">Achievements</h2>
                    <ExplorerBadgeModal missionStatus={missionStatus} />
                </section>
            )} */}

            <section className="mb-8">
                <h2 className="text-2xl font-semibold mb-4 text-text">Stats</h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="rounded-xl border border-default bg-surface p-5">
                        <p className="text-sm text-muted">Parties Attended</p>
                        <p className="mt-2 text-3xl font-bold text-text">{partiesAttendedTotal}</p>
                    </div>

                    <div className="rounded-xl border border-default bg-surface p-5">
                        <p className="text-sm text-muted">Average Events / Month</p>
                        <p className="mt-2 text-3xl font-bold text-text">{averageEventsPerMonth.toFixed(1)}</p>
                    </div>

                    <div className="rounded-xl border border-default bg-surface p-5">
                        <p className="text-sm text-muted">Total Ticket Spend</p>
                        <p className="mt-2 text-3xl font-bold text-text">{moneyFormatter.format(totalMoneySpent)}</p>
                    </div>

                    <div className="rounded-xl border border-default bg-surface p-5">
                        <p className="text-sm text-muted mb-2">Top 3 Visited Venues</p>
                        {topVisitedVenues.length > 0 ? (
                            <ol className="space-y-1 text-sm text-text">
                                {topVisitedVenues.map(([venueName, visits]) => (
                                    <li key={venueName} className="flex items-center justify-between gap-2">
                                        <span className="truncate">{venueName}</span>
                                        <span className="text-muted">{visits}x</span>
                                    </li>
                                ))}
                            </ol>
                        ) : (
                            <p className="text-sm text-muted">No venue attendance yet.</p>
                        )}
                    </div>
                </div>

                <div className="mt-4 rounded-xl border border-yellow-400/30 bg-gradient-to-br from-yellow-50 to-surface p-5 shadow-sm dark:from-yellow-400/10 dark:to-surface">
                    <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                        <div>
                            <p className="text-sm text-muted">Points Earned</p>
                            <p className="mt-2 text-3xl font-bold text-text">{pointsSummary.totalPoints.toLocaleString()}</p>
                        </div>
                        <Link href="/leaderboard" className="btn-highlighted rounded-lg px-4 py-2 text-sm font-semibold w-fit">
                            View leaderboard
                        </Link>
                    </div>

                    <div className="mt-4 flex flex-wrap gap-2 text-sm">
                        {Object.keys(pointsSummary.breakdown).length === 0 ? (
                            <span className="text-muted">Earn points by RSVPing, sharing, reviewing, and referring.</span>
                        ) : (
                            Object.entries(pointsSummary.breakdown).map(([action, points]) => (
                                <span key={action} className="rounded-full border border-border bg-bg px-3 py-1 text-text">
                                    {action}: {points}
                                </span>
                            ))
                        )}
                    </div>
                </div>
            </section>

            <BlockedUsers />

            {/* Followed Users */}
            <CollapsedSectionModal
                title="Following"
                count={followedUsers.length}
                emptyMessage="Not following anyone yet"
                discoverHref="/search?categories=users"
                discoverLabel="Discover Users"
                modalChildren={followedUserItems(true)}
            >
                {followedUserItems(false)}
            </CollapsedSectionModal>

            {/* Favorite Venues */}
            <CollapsedSectionModal
                title="Favorite Venues"
                count={followedVenues.length}
                emptyMessage="No favorite venues yet"
                discoverHref="/search?categories=venues"
                discoverLabel="Discover Venues"
                modalChildren={followedVenueItems(true)}
            >
                {followedVenueItems(false)}
            </CollapsedSectionModal>

            {/* Favorite DJs */}
            <CollapsedSectionModal
                title="Favorite DJs"
                count={favoriteDJs.length}
                emptyMessage="No favorite DJs yet"
                discoverHref="/search?categories=hosts"
                discoverLabel="Discover DJs"
                modalChildren={favoriteDJItems(true)}
            >
                {favoriteDJItems(false)}
            </CollapsedSectionModal>

            {/* Upcoming Events - kept fully displayed */}
            <section className="mb-8">
                <div className="mb-4 flex flex-col gap-3">
                    <h2 className="text-2xl font-semibold text-text">Upcoming Events ({upcomingEvents.length})</h2>
                    <div className="w-fit self-start">
                        <MakePartyPlanButton
                            upcomingEvents={upcomingEvents.map((event: Event) => ({
                                id: event.id,
                                title: event.title,
                                startdate: event.startdate,
                                starttime: event.starttime,
                                location: event.location,
                                price: event.price,
                            }))}
                        />
                    </div>
                </div>
                <div className="space-y-4">
                    {upcomingEvents.map((event: Event, index: number) => (
                        <SearchResult key={`${event.id}-${index}`} header={event.title} subheader={event.description} date={event.startdate + " " + event.starttime} price={event.price} location={event.location} img={event.imageurl} entityId={event.id} entity="events" event={event}/>
                        ))}
                    {upcomingEvents.length === 0 && (
                        <div>
                        <p className="text-text">No upcoming events</p>
                        <Link
                        className="btn-highlight bg-opacity-40 hover:bg-opacity-80 text-white font-semibold px-3 py-2 rounded-lg transition-all flex items-center gap-2 z-10 w-fit"
                        href="/search?categories=events"
                    >
                        Discover Events
                    </Link>
                        </div>
                    )}
                </div>
            </section>

            {/* Past Events - only 5 most recent shown, rest behind "See more" */}
            <section className="mb-8">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-2xl font-semibold text-text">Past Events ({pastEvents.length})</h2>
                    <div className="flex flex-wrap gap-2">
                        {modalEvents.length >= 2 && (
                            <EventRankingModal
                                comparisons={modalComparisons}
                                skippedPairs={skippedEventComparisons}
                                attendedEvents={modalEvents}
                                reviewableEvents={[]}
                                autoOpen={false}
                            />
                        )}
                        <AllTimeEventRankingsButton
                            rankings={allTimeEventRankings}
                            provisional={eventRanking.nextMatchup !== null}
                            hasConflicts={eventRanking.hasConflicts}
                        />
                    </div>
                </div>
                <ExpandableList
                    items={pastEventItems}
                    initialCount={5}
                    emptyMessage="No past events"
                />
            </section>

           {/* Past Comments - only 5 most recent shown, rest behind "See more" */}
            <section className="mb-8">
                <h2 className="text-2xl font-semibold mb-4 text-text">Reviews ({userReviews.length})</h2>
                <ExpandableList
                    items={reviewItems}
                    initialCount={5}
                    emptyMessage="No past comments"
                />
            </section>
        </div>
    );
}
