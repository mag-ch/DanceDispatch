'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Star } from 'lucide-react';
import { EVENT_BANNERS, type EventBannerType } from '@/lib/event-banners';

const TOOLTIP_WIDTH = 256;

export function EventBanner({ banner, note }: { banner?: EventBannerType; note?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [tooltip, setTooltip] = useState<{ left: number; top: number } | null>(null);
  const isOpen = tooltip !== null;

  const open = useCallback(() => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    const half = Math.min(TOOLTIP_WIDTH, window.innerWidth - 16) / 2;
    const center = rect.left + rect.width / 2;
    setTooltip({
      left: Math.min(Math.max(center, half + 8), window.innerWidth - half - 8),
      top: rect.bottom + 6,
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
      {label}
      {tooltip && (
        <span
          role="tooltip"
          style={{ position: 'fixed', left: tooltip.left, top: tooltip.top, width: TOOLTIP_WIDTH, maxWidth: 'calc(100vw - 16px)' }}
          className="z-50 -translate-x-1/2 rounded-lg bg-zinc-900 px-3 py-2 text-center text-xs font-normal normal-case tracking-normal text-white shadow-lg"
        >
          {text}
        </span>
      )}
    </div>
  );
}
