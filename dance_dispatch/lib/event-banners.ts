// Add new banner types here; each defines its own label and color classes.
export const EVENT_BANNERS = {
  dispatchers_pick: {
    label: "Dispatcher's Pick",
    className: 'bg-gradient-to-r from-amber-400 to-yellow-300 text-amber-950',
    swatchClassName: 'bg-amber-400',
  },
} as const;

export type EventBannerType = keyof typeof EVENT_BANNERS;

export function isEventBannerType(value: unknown): value is EventBannerType {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(EVENT_BANNERS, value);
}
