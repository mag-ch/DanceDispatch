'use server';

import type { HostType } from '@/lib/host-types';
import type { EventBannerType } from '@/lib/event-banners';

export interface Event {
    id: string;
    title: string;
    startdate: string;
    starttime: string;
    enddate: string;
    endtime: string;
    locationid: string;
    location: string;
    description: string;
    price?: number;
    imageurl?: string;
    externallink?: string;
    hostNames?: string[]; 
    hostIDs?: string[]; 
    hostGenres?: string[];
    // Parallel to hostIDs; null means a plain "host".
    hostTypes?: (HostType | null)[];
    series_id?: string;
    banner?: EventBannerType;
    bannerNote?: string;
    // Add other fields as needed based on your CSV structure
}
export interface Venue {
    id: string;
    name: string;
    address: string;
    type: string;
    bio: string;
    website: string;
    photourls: string;
    // Add other fields as needed based on your CSV structure
}
export interface Host {
    id: string;
    name: string;
    bio: string;
    photoUrl: string;
    host_type: HostType;
    genres: string[];
    externalLinks?: HostExternalLink[];
    // Add other fields as needed based on your CSV structure
}

export interface HostExternalLink {
    type?: string;
    url: string;
    embed_code?: string;
}

function inferPlatformFromUrl(url: string): string {
    const normalized = url.toLowerCase();
    if (normalized.includes('soundcloud.com')) return 'soundcloud';
    if (normalized.includes('youtube.com') || normalized.includes('youtu.be')) return 'youtube';
    if (normalized.includes('spotify.com')) return 'spotify';
    if (normalized.includes('instagram.com')) return 'instagram';
    if (normalized.includes('mixcloud.com')) return 'mixcloud';
    return 'website';
}

export async function getBoroughFromAddress(address: string): Promise<string> {
    const boroughs = ['Manhattan', 'Brooklyn', 'Queens', 'Bronx', 'Staten Island'];
    for (const borough of boroughs) {
        if (address.toLowerCase().includes(borough.toLowerCase())) {
            return borough;
        }
    }
    return 'Unknown';
}

const parseDateOnlyAsLocal = (dateStr: string) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
    if (!match) return new Date(dateStr);

    const year = Number(match[1]);
    const month = Number(match[2]) - 1;
    const day = Number(match[3]);
    return new Date(year, month, day);
};

export async function formatDateOnly(dateStr: string, timeStr?: string) {
    const date = parseDateOnlyAsLocal(dateStr);
    if (timeStr) {
        const [hours, minutes] = timeStr.split(':').map(Number);
        date.setHours(hours, minutes);
    }
    return new Intl.DateTimeFormat('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
    }).format(date);
};

export interface EventReview {
    id?: string;
    eventName: string;
    eventId: string;
    eventImageUrl?: string;
    username:string;
    dateSubmitted: string;
     userId?: string;
    user_id?: string;
    rating?: number;
    mainComment?: string;
    venueReview?: {
      venueId: string;
        venueName: string;
        rating: number;
        comments: string;
    };
    djReviews?: {
      djId: string;
        djName: string;
        rating: number;
        comments: string;
    }[];
    privacyLevel: 'public' | 'private' | 'anonymous';
    mediaPaths?: string[];
    /** Submitted before the event started: shown as a "Comment" rather than a "Review". */
    isPreEvent?: boolean;
 
}

  export interface ReviewActivityPreview {
    id: string;
    eventId: string;
    eventName: string;
    username: string;
    createdAt: string;
    comment: string;
    rating: number | null;
  }

  export interface ReviewActivityHighlight {
    entityType: 'host' | 'venue';
    entityId: string;
    entityName: string;
    reviewCount: number;
    reviewsThisWeek: number;
    reviewsThisMonth: number;
    previews: ReviewActivityPreview[];
  }

export interface ReviewReply {
    id: string;
    reviewId: string;
    parentReplyId: string | null;
    userId: string;
    username: string;
    comment: string;
    createdAt: string;
    replies: ReviewReply[];
}


export async function processUrl(url: string): Promise<string> {
    // strip [ and ] and " and ' from url if present
    url = url.replace(/[\[\]"']/g, '');
    return url;
}


export async function prettifyCase(str: string): Promise<string> {
    const readable = str.replace(/_/g, ' ');
    return readable.slice(0, 1).toUpperCase() + readable.slice(1);
}

export async function resolveImageUrl(
  imageUrl: string | undefined,
  fallbackUrl: string,
  timeoutMs = 5000
): Promise<string> {
    if (!imageUrl) {
        return fallbackUrl;
    }
  return new Promise((resolve) => {
    const img = new Image();

    const timeout = setTimeout(() => {
      cleanup();
      resolve(fallbackUrl);
    }, timeoutMs);

    const cleanup = () => {
      clearTimeout(timeout);
      img.onload = null;
      img.onerror = null;
    };

    img.onload = () => {
      cleanup();
      resolve(imageUrl);
    };

    img.onerror = () => {
      cleanup();
      resolve(fallbackUrl);
    };

    img.src = imageUrl;
  });
}

export async function resolveServerImageUrl(
  imageUrl?: string | null,
  fallback = '/images/default_events.jpg'
): Promise<string> {
  if (!imageUrl?.trim()) {
    return fallback;
  }

  try {
    const response = await fetch(imageUrl, {
      method: 'HEAD',
      cache: 'force-cache',
    });
    return response.status === 200 ? imageUrl : fallback;
  } catch {
    return fallback;
  }
}