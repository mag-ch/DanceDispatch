'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { HelpCircle, Star } from 'lucide-react';
import { EVENT_BANNERS, type EventBannerType } from '@/lib/event-banners';

const TOOLTIP_WIDTH = 256;

export function EventBanner({ banner, note }: { banner?: EventBannerType; note?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [tooltip, setTooltip] = useState<{ left: number; top: number; above: boolean } | null>(null);
  const isOpen = tooltip !== null;

  const open = useCallback(() => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    const half = Math.min(TOOLTIP_WIDTH, window.innerWidth - 16) / 2;
    const center = rect.left + rect.width / 2;
    // Prefer showing above the banner so the title below stays readable; flip only when there's no room.
    const above = rect.top > 100;
    setTooltip({
      left: Math.min(Math.max(center, half + 8), window.innerWidth - half - 8),
      top: above ? rect.top - 6 : rect.bottom + 6,
      above,
    });
  }, []);
  const close = useCallback(() => setTooltip(null), []);

  useEffect(() => {
    if (!isOpen) return;
    const onOutside = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) close();
    };
    window.addEventListener('scroll', close, { passive: true, capture: true });
    document.addEventListener('pointerdown', onOutside);
    return () => {
      window.removeEventListener('scroll', close, true);
      document.removeEventListener('pointerdown', onOutside);
    };
  }, [isOpen, close]);

  if (!banner) return null;
  const { label, className, defaultNote } = EVENT_BANNERS[banner];
  const text = note?.trim() || defaultNote;
  const isTouch = () => window.matchMedia('(hover: none)').matches;

  return (
    <div
      ref={ref}
      className={`flex cursor-help items-center justify-center gap-1.5 px-3 py-1 text-[11px] font-bold uppercase tracking-wide ${className}`}
      onMouseEnter={() => { if (!isTouch()) open(); }}
      onMouseLeave={() => { if (!isTouch()) close(); }}
      onClick={(event) => {
        // The banner sits inside a card link; on touch a tap toggles the tooltip instead of navigating.
        if (!isTouch()) return;
        event.preventDefault();
        event.stopPropagation();
        if (isOpen) close(); else open();
      }}
    >
      <Star className="h-3 w-3 fill-current" aria-hidden="true" />
      <span className="underline decoration-dotted underline-offset-2">{label}</span>
      <HelpCircle className="h-3 w-3" aria-hidden="true" />
      {tooltip && (
        <span
          role="tooltip"
          style={{ position: 'fixed', left: tooltip.left, top: tooltip.top, width: TOOLTIP_WIDTH, maxWidth: 'calc(100vw - 16px)' }}
          className={`z-50 -translate-x-1/2 ${tooltip.above ? '-translate-y-full' : ''} rounded-lg px-3 py-2 text-center text-xs font-semibold normal-case tracking-normal shadow-lg ${className}`}
        >
          {text}
        </span>
      )}
    </div>
  );
}
