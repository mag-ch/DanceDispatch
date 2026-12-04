'use client';

import { useState, useCallback, useMemo, useEffect } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Swords,
  X,
  Check,
  Loader2,
  Trophy,
  RotateCcw,
  Star,
  Sparkles,
} from 'lucide-react';
import { saveEventComparison, skipEventComparison, updateEventComparison, markEventNotAttended } from '@/lib/saveEventComparisons';
import { rankEvents } from '@/lib/event-rankings';

export type ModalEvent = {
  id: string;
  title: string;
  subtitle: string;
  imageUrl?: string;
  date: string;
};

export type ModalComparison = {
  id: string;
  eventA: ModalEvent;
  eventB: ModalEvent;
  winnerId: string;
};

type Props = {
  comparisons: ModalComparison[];
  skippedPairs: [string, string][];
  reviewableEvents: ModalEvent[];
  attendedEvents: ModalEvent[];
  autoOpen?: boolean;
};

const SESSION_KEY = 'event-ranking-modal-shown';
const AUTO_CLOSE_SECONDS = 3;

export function EventRankingModal({
  comparisons: initialComparisons,
  skippedPairs: initialSkippedPairs,
  attendedEvents: initialAttendedEvents,
  reviewableEvents,
  autoOpen = true,
}: Props) {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [attendedEvents, setAttendedEvents] = useState(initialAttendedEvents);
  const [comparisons, setComparisons] = useState(initialComparisons);
  const [skippedPairs, setSkippedPairs] = useState(initialSkippedPairs);
  const [activeTab, setActiveTab] = useState<'matchup' | 'history' | 'rankings'>('matchup');
  const [voting, setVoting] = useState(false);
  const [justVoted, setJustVoted] = useState(false);
  const [keepOpen, setKeepOpen] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(AUTO_CLOSE_SECONDS);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const eventMap = useMemo(() => {
    const map = new Map<string, ModalEvent>();
    attendedEvents.forEach((e) => map.set(e.id, e));
    return map;
  }, [attendedEvents]);

  const ranking = useMemo(() => rankEvents(
    attendedEvents.map((event) => event.id),
    comparisons.map((comparison) => ({
      eventAId: comparison.eventA.id,
      eventBId: comparison.eventB.id,
      winnerId: comparison.winnerId,
    })),
    reviewableEvents.map((event) => event.id),
    skippedPairs
  ), [attendedEvents, comparisons, reviewableEvents, skippedPairs]);
  const currentMatchup = useMemo(() => ranking.nextMatchup
    ? [eventMap.get(ranking.nextMatchup[0])!, eventMap.get(ranking.nextMatchup[1])!] as const
    : null, [eventMap, ranking.nextMatchup]);

  useEffect(() => {
    const alreadyShown = sessionStorage.getItem(SESSION_KEY);
    if (autoOpen && !alreadyShown && ranking.nextMatchup) {
      setIsOpen(true);
      sessionStorage.setItem(SESSION_KEY, 'true');
    }
  }, [autoOpen, ranking.nextMatchup]);

  // Close shortly after a vote unless the user interacts with the confirmation or leaves the matchup tab.
  useEffect(() => {
    if (!justVoted || !isOpen || activeTab !== 'matchup' || keepOpen) return;
    if (secondsLeft <= 0) {
      setIsOpen(false);
      setJustVoted(false);
      return;
    }
    const timer = setTimeout(() => setSecondsLeft((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [justVoted, isOpen, activeTab, keepOpen, secondsLeft]);

  useEffect(() => {
    if (justVoted) setSecondsLeft(AUTO_CLOSE_SECONDS);
    else setKeepOpen(false);
  }, [justVoted]);

  const handleVote = useCallback(
    async (winnerId: string) => {
      if (!currentMatchup || voting) return;
      setVoting(true);
      setError(null);

      const [eventA, eventB] = currentMatchup;
      try {
        const result = await saveEventComparison(eventA.id, eventB.id, winnerId);
        if (!result.success) {
          setError(result.error || 'Unable to save your vote. Please try again.');
          return;
        }
        setComparisons((prev) => [...prev, {
          id: result.comparisonId ?? `temp-${Date.now()}`,
          eventA,
          eventB,
          winnerId,
        }]);
        setJustVoted(true);
        sessionStorage.setItem(SESSION_KEY, 'true');
        router.refresh();
      } catch {
        setError('Unable to save your vote. Please try again.');
      } finally {
        setVoting(false);
      }
    },
    [currentMatchup, router, voting]
  );

  const handleSkip = useCallback(async () => {
    if (!currentMatchup || voting) return;
    setVoting(true);
    setError(null);
    const [eventA, eventB] = currentMatchup;
    try {
      const result = await skipEventComparison(eventA.id, eventB.id);
      if (!result.success) {
        setError(result.error || 'Unable to skip this matchup. Please try again.');
        return;
      }
      setSkippedPairs((prev) => [...prev, [eventA.id, eventB.id]]);
      router.refresh();
    } catch {
      setError('Unable to skip this matchup. Please try again.');
    } finally {
      setVoting(false);
    }
  }, [currentMatchup, router, voting]);

  const handleDidntGo = useCallback(
    async (eventId: string) => {
      if (voting) return;
      setVoting(true);
      setError(null);
      try {
        const result = await markEventNotAttended(eventId);
        if (!result.success) {
          setError(result.error || 'Unable to update attendance. Please try again.');
          return;
        }
        setAttendedEvents((prev) => prev.filter((event) => event.id !== eventId));
        setComparisons((prev) =>
          prev.filter((c) => c.eventA.id !== eventId && c.eventB.id !== eventId)
        );
        setJustVoted(false);
        router.refresh();
      } catch {
        setError('Unable to update attendance. Please try again.');
      } finally {
        setVoting(false);
      }
    },
    [router, voting]
  );

  const handleNextMatchup = useCallback(() => {
    setJustVoted(false);
  }, []);

  const handleUpdateComparison = useCallback(
    async (comp: ModalComparison, newWinnerId: string) => {
      if (comp.id.startsWith('temp-')) return;
      setUpdatingId(comp.id);
      setError(null);
      try {
        const result = await updateEventComparison(
          comp.id,
          newWinnerId,
          comp.eventA.id,
          comp.eventB.id
        );
        if (!result.success) {
          setError(result.error || 'Unable to update your vote. Please try again.');
          return;
        }
        setComparisons((prev) =>
          prev.map((c) => (c.id === comp.id ? { ...c, winnerId: newWinnerId } : c))
        );
        router.refresh();
      } catch {
        setError('Unable to update your vote. Please try again.');
      } finally {
        setUpdatingId(null);
      }
    },
    [router]
  );

  const handleManualClose = useCallback(() => {
    setIsOpen(false);
    sessionStorage.setItem(SESSION_KEY, 'true');
  }, []);

  if (!isOpen) {
    return (
      <button
        onClick={() => setIsOpen(true)}
        className="group btn-highlighted flex items-center gap-2.5 rounded-xl border px-5 py-3 text-sm font-bold text-text"
      >
        <Swords className="h-4 w-4 transition-transform group-hover:rotate-[-12deg]" />
        <span>Event Match Ups</span>
      </button>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={handleManualClose}
      />

      <div className="relative w-full max-w-lg max-h-[85vh] overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-amber-500/10">
              <Swords className="w-4 h-4 text-amber-400" />
            </div>
            <h2 className="text-base font-semibold text-zinc-100">Event Match Ups</h2>
          </div>
          <button
            onClick={handleManualClose}
            className="p-2 rounded-lg text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-zinc-800 shrink-0">
          {(['matchup', 'history', 'rankings'] as const).map((tab) => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`flex-1 py-3 text-xs font-medium uppercase tracking-wider transition-colors ${
                activeTab === tab
                  ? 'text-amber-400 border-b-2 border-amber-400'
                  : 'text-zinc-500 hover:text-zinc-300'
              }`}
            >
              {tab === 'matchup' && 'Match Up'}
              {tab === 'history' && `History (${comparisons.length})`}
              {tab === 'rankings' && 'Rankings'}
            </button>
          ))}
        </div>

        {/* Content */}
        <div className="overflow-y-auto flex-1">
          {error && <p role="alert" className="mx-5 mt-4 rounded-lg bg-red-950/60 p-3 text-sm text-red-200">{error}</p>}
          {activeTab === 'matchup' && (
            <div className="p-5">
              {justVoted ? (
                <div
                  className="text-center py-8"
                  onPointerDown={() => setKeepOpen(true)}
                  onFocus={() => setKeepOpen(true)}
                >
                  <div className="inline-flex items-center justify-center w-14 h-14 rounded-full bg-emerald-500/10 text-emerald-400 mb-4">
                    <Check className="w-7 h-7" />
                  </div>
                  <h3 className="text-lg font-semibold mb-1 text-zinc-100">Vote recorded</h3>
                  <p className="mb-5 h-4 text-xs text-zinc-500" aria-live="off">
                    {!keepOpen && secondsLeft > 0 ? `Closing in ${secondsLeft}s` : ''}
                  </p>
                  
                    {currentMatchup
                      ? <button
                      onClick={handleNextMatchup}
                      className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-sm font-semibold transition-colors"
                    >
                      <RotateCcw className="w-4 h-4" />
                      Next Matchup
                    </button>
                      :
                      <div>
                      <p>All caught up on matchups!</p>
                      <Link
            href="/search?includePast=true"
            className="w-full sm:w-auto text-center rounded-lg bg-purple-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-purple-500 transition-colors shadow-lg shadow-purple-900/20"
          >
            Review a past event to add it to your RSVPs and unlock more matchups
          </Link>
          </div>
                      }
                 
                </div>
              ) : currentMatchup ? (
                <div>
                  <p className="text-center text-xs text-zinc-500">
                    Which party did you prefer?
                  </p>
                  <div className="mt-2 mb-4 flex justify-center">
                    <button
                      onClick={handleSkip}
                      disabled={voting}
                      className="rounded-lg border border-zinc-700 px-3 py-1 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-500 hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      No decision
                    </button>
                  </div>
                  <div className="flex items-stretch gap-3">
                    {[currentMatchup[0], currentMatchup[1]].map((event, idx) => (
                      <div key={event.id} className="flex-1 flex flex-col gap-2">
                      <button
                        onClick={() => handleVote(event.id)}
                        disabled={voting}
                        className={`
                          group relative flex-1 w-full rounded-xl border transition-all duration-200 text-left
                          border-zinc-800 bg-zinc-900 hover:border-amber-500/40 hover:bg-zinc-800/60
                          ${voting ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
                        `}
                      >
                        <div className="relative aspect-[4/3] w-full overflow-hidden rounded-t-xl bg-zinc-800">
                          {event.imageUrl ? (
                            <Image
                              src={event.imageUrl}
                              alt={event.title}
                              fill
                              className="object-cover transition-transform duration-300 group-hover:scale-105"
                              sizes="200px"
                            />
                          ) : (
                            <div className="w-full h-full bg-zinc-800" />
                          )}
                        </div>
                        <div className="p-3">
                          <p className="text-sm font-semibold text-zinc-100 line-clamp-2">
                            {event.title}
                          </p>
                          <p className="mt-0.5 text-xs text-zinc-500 truncate">
                            {event.subtitle} · {event.date}
                          </p>
                        </div>
                        <div className="absolute top-2 left-2">
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-black/60 text-white backdrop-blur-sm">
                            {idx === 0 ? 'A' : 'B'}
                          </span>
                        </div>
                      </button>
                      <button
                        onClick={() => handleDidntGo(event.id)}
                        disabled={voting}
                        className="w-full rounded-lg border border-zinc-800 px-2 py-1.5 text-xs font-medium text-zinc-400 hover:border-red-500/40 hover:text-red-400 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        I didn&apos;t go
                      </button>
                      </div>
                    ))}
                  </div>
                  <div className="mt-4 flex items-center justify-center">
                    <span className="text-[10px] font-black text-zinc-600 italic tracking-widest">
                      VS
                    </span>
                  </div>
                </div>
              ) : (
                <div className="text-center py-10">
                  <div className="inline-flex items-center justify-center w-14 h-14 rounded-full bg-zinc-800 text-zinc-500 mb-4">
                    <Trophy className="w-7 h-7" />
                  </div>
                  <h3 className="text-lg font-semibold text-zinc-100">All caught up</h3>
                  <p className="mt-1 text-sm text-zinc-400 max-w-xs mx-auto">
                    Your all-time parties are ranked based on your matchups. Add more past
                    events to unlock new comparisons.
                  </p>

                  {reviewableEvents.length > 0 && (
                    <div className="mt-6 text-left">
                      <p className="text-xs font-medium text-zinc-400 mb-3 px-1">
                        Review past events to add them to your RSVPs and unlock more matchups:
                      </p>
                      <div className="space-y-2">
                        {reviewableEvents.slice(0, 5).map((event) => (
                          <Link
                            key={event.id}
                            href={`/events/${event.id}?showReviewModal=true`}
                            onClick={handleManualClose}
                            className="flex items-center gap-3 px-3 py-2.5 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-zinc-700 transition-colors"
                          >
                            <div className="w-8 h-8 rounded-md bg-zinc-800 shrink-0 overflow-hidden relative">
                              {event.imageUrl && (
                                <Image
                                  src={event.imageUrl}
                                  alt={event.title}
                                  fill
                                  className="object-cover"
                                  sizes="32px"
                                />
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-medium text-zinc-200 truncate">
                                {event.title}
                              </p>
                              <p className="text-xs text-zinc-500 truncate">
                                {event.subtitle}
                              </p>
                            </div>
                            <Star className="w-4 h-4 text-zinc-600" />
                          </Link>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTab === 'history' && (
            <div className="p-5 space-y-3">
              {comparisons.length === 0 ? (
                <p className="text-center text-sm text-zinc-500 py-8">
                  No matchups yet.
                </p>
              ) : (
                <>
                  <p className="text-[11px] text-center text-zinc-500 uppercase tracking-wider">
                    Tap the loser to change your vote
                  </p>
                  {comparisons.map((comp) => (
                    <div
                      key={comp.id}
                      className="rounded-xl p-3"
                    >
                      <div className="flex items-center gap-2">
                        {/* Event A — fixed 50% width */}
                        <button
                          onClick={() =>
                            comp.winnerId !== comp.eventA.id &&
                            handleUpdateComparison(comp, comp.eventA.id)
                          }
                          disabled={updatingId === comp.id || comp.id.startsWith('temp-')}
                          className={`w-1/2 text-left rounded-lg p-2.5 transition-colors min-w-0 ${
                            comp.winnerId === comp.eventA.id
                              ? 'btn-highlighted border border-amber-500/20'
                              : 'bg-zinc-800/40 hover:bg-zinc-800 border border-transparent'
                          }`}
                        >
                          <p
                            className={`text-xs font-medium truncate ${
                              comp.winnerId === comp.eventA.id
                                ? 'text-amber-300'
                                : 'text-zinc-400'
                            }`}
                          >
                            {comp.eventA.title}
                          </p>
                        </button>

                        <span className="shrink-0 text-[10px] font-black text-zinc-600 italic">
                          VS
                        </span>

                        {/* Event B — fixed 50% width */}
                        <button
                          onClick={() =>
                            comp.winnerId !== comp.eventB.id &&
                            handleUpdateComparison(comp, comp.eventB.id)
                          }
                          disabled={updatingId === comp.id || comp.id.startsWith('temp-')}
                          className={`w-1/2 text-left rounded-lg p-2.5 transition-colors min-w-0 ${
                            comp.winnerId === comp.eventB.id
                              ? 'btn-highlighted border border-amber-500/20'
                              : 'bg-zinc-800/40 hover:bg-zinc-800 border border-transparent'
                          }`}
                        >
                          <p
                            className={`text-xs font-medium truncate ${
                              comp.winnerId === comp.eventB.id
                                ? 'text-amber-300'
                                : 'text-zinc-400'
                            }`}
                          >
                            {comp.eventB.title}
                          </p>
                        </button>
                      </div>

                      {updatingId === comp.id && (
                        <p className="mt-2 text-[10px] text-zinc-600 text-center">
                          <span className="flex items-center justify-center gap-1">
                            <Loader2 className="w-3 h-3 animate-spin" />
                            Updating...
                          </span>
                        </p>
                      )}
                      {comp.id.startsWith('temp-') && (
                        <p className="mt-2 text-[10px] text-zinc-600 text-center">
                          Refresh the page to edit this vote
                        </p>
                      )}
                    </div>
                  ))}
                </>
              )}
            </div>
          )}

          {activeTab === 'rankings' && (
            <div className="p-5">
              {comparisons.length === 0 && skippedPairs.length === 0 ? (
                <p className="text-center text-sm text-zinc-500 py-8">
                  Complete some matchups to see your rankings.
                </p>
              ) : (
                <div className="space-y-2">
                  {ranking.nextMatchup && (
                    <p className="text-xs text-zinc-400">Rankings are provisional until you finish the suggested matchups.</p>
                  )}
                  {ranking.hasConflicts && (
                    <p className="text-xs text-zinc-400">Skipped matchups and conflicting preferences share a rank.</p>
                  )}
                  <p className="text-xs text-zinc-400">Scores show wins minus losses; order also uses implied preferences.</p>
                  {ranking.rankings.map((r, idx) => {
                    const skipped = skippedPairs.some(([a, b]) => a === r.eventId || b === r.eventId);
                    const hasVotes = r.wins + r.losses > 0;
                    return (
                      <div
                        key={r.eventId}
                        className={`flex items-center gap-3 px-3 py-2.5 rounded-lg ${
                          idx === 0
                            ? 'bg-amber-500/5 border border-amber-500/10'
                            : 'bg-zinc-900/50 border border-zinc-800/50'
                        }`}
                      >
                        <div
                          className={`
                          flex items-center justify-center w-6 h-6 rounded-md text-[10px] font-bold shrink-0
                          ${idx === 0 ? 'bg-amber-500/15 text-amber-400' : ''}
                          ${idx === 1 ? 'bg-zinc-500/15 text-zinc-300' : ''}
                          ${idx === 2 ? 'bg-orange-500/15 text-orange-400' : ''}
                          ${idx > 2 ? 'bg-zinc-800 text-zinc-500' : ''}
                        `}
                        >
                          {!hasVotes && !skipped ? '–' : idx === 0 && r.rank === 1 ? <Sparkles className="w-3 h-3" /> : r.rank}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-zinc-200 truncate">
                            {eventMap.get(r.eventId)?.title}
                          </p>
                          <p className="text-xs text-zinc-500 truncate">
                            {skipped ? 'Approx. same as skipped matchup' : !hasVotes ? 'Not compared' : eventMap.get(r.eventId)?.subtitle}
                          </p>
                        </div>
                        <span
                          className={`text-xs font-mono ${
                            r.score > 0 ? 'text-emerald-400' : r.score < 0 ? 'text-red-400' : 'text-zinc-500'
                          }`}
                        >
                          {!hasVotes ? '' : r.score > 0 ? `+${r.score}` : r.score}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}