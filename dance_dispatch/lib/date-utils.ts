type EventDateFields = {
    startdate: string;
    starttime?: string | null;
    enddate?: string | null;
    endtime?: string | null;
};

const HOUR_MS = 60 * 60 * 1000;

const easternClock = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

/** Reads the New York wall clock at an instant, returned as if that clock reading were UTC. */
function easternWallMs(instant: number): number {
    const parts = new Map(easternClock.formatToParts(new Date(instant)).map((part) => [part.type, part.value]));
    return Date.parse(
        `${parts.get('year')}-${parts.get('month')}-${parts.get('day')}T${parts.get('hour')}:${parts.get('minute')}:${parts.get('second')}Z`
    );
}

/**
 * Event dates and times are stored as New York wall-clock values. This returns the real instant,
 * whatever time zone the server or browser uses. When clocks go back, 1:00-1:59 AM happens twice:
 * starts use the first one and ends use the second, so a party never closes an hour early.
 */
export function easternInstant(date: string, time: string, edge: 'start' | 'end' = 'start'): Date {
    const wall = Date.parse(`${date.split('T')[0]}T${time}Z`);
    if (Number.isNaN(wall)) return new Date(NaN);
    // New York is 4 hours behind UTC in summer and 5 in winter.
    const matches = [wall + 4 * HOUR_MS, wall + 5 * HOUR_MS].filter((instant) => easternWallMs(instant) === wall);
    // No match means the time is skipped when clocks go forward.
    if (matches.length === 0) return new Date(wall + 5 * HOUR_MS);
    return new Date(edge === 'end' ? matches[matches.length - 1] : matches[0]);
}

/** Today's date in New York, as YYYY-MM-DD. */
export function easternToday(now: Date = new Date()): string {
    return new Date(easternWallMs(now.getTime())).toISOString().slice(0, 10);
}

export function eventStartInstant(event: EventDateFields): Date {
    return easternInstant(event.startdate, event.starttime || '00:00:00');
}

export function eventEndInstant(event: EventDateFields): Date {
    return easternInstant(event.enddate || event.startdate, event.endtime || event.starttime || '23:59:59', 'end');
}

export function isUpcoming(event: EventDateFields, now: Date = new Date()): boolean {
    return eventEndInstant(event) >= now;
}

/** True when something was submitted before the event started (used to tell "Comments" from "Reviews"). */
export function isBeforeEventStart(
    event: Pick<EventDateFields, 'startdate' | 'starttime'>,
    submittedAt: string | Date
): boolean {
    const start = eventStartInstant(event);
    if (Number.isNaN(start.getTime())) return false;
    return new Date(submittedAt) < start;
}

const parseDateOnlyAsLocal = (dateStr: string) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
    if (!match) return new Date(dateStr);

    const year = Number(match[1]);
    const month = Number(match[2]) - 1;
    const day = Number(match[3]);
    return new Date(year, month, day);
};

export const formatDateOnly = (dateStr: string, timeStr?: string) => {
    const date = parseDateOnlyAsLocal(dateStr);
    if (timeStr) {
        const [hours, minutes] = timeStr.split(':').map(Number);
        date.setHours(hours, minutes);
    }

    return new Intl.DateTimeFormat('en-US', {
        month: 'short',
        day: 'numeric',
        //year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
    }).format(date);
};
