import type { Event, Venue } from './utils';

export interface DuplicateCandidate {
    title: string;
    startdate: string;
    starttime: string;
    locationid?: string;
    venueName?: string;
    venueAddress?: string;
}

const MAX_START_GAP_MINUTES = 60;
const FILLER_WORDS = new Set(['a', 'an', 'and', 'at', 'the', 'of', 'in', 'on', 'with', 'w', 'x', 'presents']);

const normalize = (value: string) =>
    value
        .normalize('NFKD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();

const toMinutes = (time: string) => {
    const [hours, minutes] = time.split(':').map(Number);
    return hours * 60 + minutes;
};

function hasSimilarName(first: string, second: string): boolean {
    const a = normalize(first);
    const b = normalize(second);
    if (!a || !b) return false;
    if (a === b) return true;

    const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
    if (shorter.length >= 5 && ` ${longer} `.includes(` ${shorter} `)) return true;

    const words = (value: string) => new Set(value.split(' ').filter((word) => !FILLER_WORDS.has(word)));
    const aWords = words(a);
    const bWords = words(b);
    const shared = [...aWords].filter((word) => bWords.has(word)).length;
    return shared > 0 && (2 * shared) / (aWords.size + bWords.size) >= 0.6;
}

const ADDRESS_ABBREVIATIONS: Record<string, string> = {
    street: 'st', saint: 'st', avenue: 'ave', av: 'ave', place: 'pl', road: 'rd', boulevard: 'blvd',
    drive: 'dr', lane: 'ln', court: 'ct', plaza: 'plz', north: 'n', south: 's', east: 'e', west: 'w',
};
const STREET_SUFFIXES = new Set(['st', 'ave', 'pl', 'rd', 'blvd', 'dr', 'ln', 'ct', 'plz']);
const UNIT = /(\s*#|\s+(suite|ste|unit|apt|basement|(\d+(st|nd|rd|th)\s+)?(floor|fl))\b).*$/i;

const addressWords = (value: string) =>
    normalize(value)
        .split(' ')
        .map((word) => ADDRESS_ABBREVIATIONS[word] ?? word.replace(/^(\d+)(st|nd|rd|th)$/, '$1'));

/** Returns null for addresses with no street, such as "Brooklyn, NY". */
function parseAddress(address: string) {
    const segments = address.split(',').map((segment) => segment.trim()).filter(Boolean);
    const numbered = segments.findIndex((segment) => /^\d+[a-z]?(-\d+)?\s+\S/i.test(segment));

    if (numbered < 0) {
        // Intersections and unnumbered streets have to match in full.
        const words = addressWords(address).filter((word) => word !== 'usa');
        return words.some((word) => STREET_SUFFIXES.has(word))
            ? { street: words.join(' '), city: '', zip: '' }
            : null;
    }

    const words = addressWords(segments[numbered].replace(UNIT, ''));
    const suffix = words.reduce((last, word, index) => (STREET_SUFFIXES.has(word) ? index : last), -1);
    const street = (suffix > 0 ? words.slice(0, suffix + 1) : words).join(' ');

    const rest = segments.slice(numbered + 1).join(', ');
    const zip = /\b\d{5}\b/.exec(rest)?.[0] ?? '';
    const city = segments
        .slice(numbered + 1)
        .filter((segment) => !/^(usa|[a-z]{2}|new york \d{5})?(\s*\d{5})?$/i.test(segment) && !/floor|suite|#/i.test(segment))
        .map(normalize)[0] ?? '';

    return { street, city, zip };
}

function isSameAddress(first: string, second: string): boolean {
    const a = parseAddress(first);
    const b = parseAddress(second);
    if (!a || !b || a.street !== b.street) return false;
    // A matching zip or city is enough; either one can be missing or mistyped.
    return (!!a.zip && a.zip === b.zip) || !a.city || !b.city || a.city === b.city;
}

const PLACEHOLDER_VENUE = /\b(tba|tbd|tbc|rsvp|to be (announced|determined|confirmed)|undisclosed|(secret|private) location)\b/;

interface Place {
    id?: string;
    name: string;
    address: string;
}

/** 'unknown' means at least one side has neither a real venue name nor a street address. */
function compareLocations(first: Place, second: Place): 'same' | 'different' | 'unknown' {
    const realName = ({ name }: Place) => (PLACEHOLDER_VENUE.test(normalize(name)) ? '' : normalize(name));
    const isKnown = (place: Place) => !!realName(place) || !!parseAddress(place.address);

    const sameRecord = !!first.id && first.id === second.id && !PLACEHOLDER_VENUE.test(normalize(first.name));
    if (sameRecord || hasSimilarName(realName(first), realName(second)) || isSameAddress(first.address, second.address)) {
        return 'same';
    }
    return isKnown(first) && isKnown(second) ? 'different' : 'unknown';
}

/**
 * Events on the same start date at the same location. When a location is unknown, a similar name
 * also matches, as does a similar start time if nothing matched on location.
 */
export function findPossibleDuplicates(events: Event[], candidate: DuplicateCandidate, venues: Venue[] = []): Event[] {
    const venueById = new Map(venues.map((venue) => [venue.id, venue]));
    const selected = venueById.get(candidate.locationid ?? '');
    const place: Place = {
        id: candidate.locationid,
        name: candidate.venueName || selected?.name || '',
        address: candidate.venueAddress || selected?.address || '',
    };

    const compared = events
        .filter((event) => event.startdate === candidate.startdate)
        .map((event) => ({
            event,
            location: compareLocations(place, {
                id: event.locationid,
                name: event.location || venueById.get(event.locationid)?.name || '',
                address: venueById.get(event.locationid)?.address || '',
            }),
        }));
    const hasLocationMatch = compared.some(({ location }) => location === 'same');

    return compared
        .filter(({ event, location }) => {
            if (location !== 'unknown') return location === 'same';

            const similarTime = Math.abs(toMinutes(event.starttime) - toMinutes(candidate.starttime)) <= MAX_START_GAP_MINUTES;
            return hasSimilarName(event.title, candidate.title) || (!hasLocationMatch && similarTime);
        })
        .map(({ event }) => event);
}
