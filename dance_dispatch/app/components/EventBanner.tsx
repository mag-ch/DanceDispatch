import { Star } from 'lucide-react';
import { EVENT_BANNERS, type EventBannerType } from '@/lib/event-banners';

export function EventBanner({ banner }: { banner?: EventBannerType }) {
  if (!banner) return null;
  const { label, className } = EVENT_BANNERS[banner];
  return (
    <div className={`flex items-center justify-center gap-1.5 px-3 py-1 text-[11px] font-bold uppercase tracking-wide ${className}`}>
      <Star className="h-3 w-3 fill-current" aria-hidden="true" />
      {label}
    </div>
  );
}
