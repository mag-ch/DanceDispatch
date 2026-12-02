// Add new banner types here; each defines its own label, color classes and default tooltip text.
export const EVENT_BANNERS = {
  dispatchers_pick: {
    label: "Dispatcher's Pick",
    className: 'bg-gradient-to-r from-amber-400 to-yellow-300 text-amber-950',
    swatchClassName: 'bg-amber-400',
    defaultNote: 'Hand-picked by the Dispatch team as an event worth checking out.',
  },
} as const;

export type EventBannerType = keyof typeof EVENT_BANNERS;

export const MAX_BANNER_NOTE_LENGTH = 160;

export function isEventBannerType(value: unknown): value is EventBannerType {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(EVENT_BANNERS, value);
}
