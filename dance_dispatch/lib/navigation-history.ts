const STORAGE_KEY = 'dance-dispatch-navigation-history';
const STATE_KEY = '__danceDispatchNavigation';
const RESET_EVENT = 'dance-dispatch-reset-navigation';

type Entry = { session: string; index: number };

function isEntry(value: unknown): value is Entry {
    if (!value || typeof value !== 'object') return false;
    const entry = value as Partial<Entry>;
    return typeof entry.session === 'string' && Number.isSafeInteger(entry.index) && (entry.index ?? -1) >= 0;
}

export function resetNavigationHistory(resetNextPush = false) {
    window.dispatchEvent(new CustomEvent(RESET_EVENT, { detail: { resetNextPush } }));
}

export function trackNavigationHistory(onChange: (canGoBack: boolean) => void) {
    const history = window.history;
    const originalPush = history.pushState;
    const originalReplace = history.replaceState;
    let active = true;
    let resetNextPush = false;
    let stored: Entry | null = null;
    try {
        const value = sessionStorage.getItem(STORAGE_KEY);
        const parsed: unknown = value ? JSON.parse(value) : null;
        if (isEntry(parsed)) stored = parsed;
    } catch (error) {
        console.warn('Unable to restore navigation history:', error);
    }

    const newEntry = (): Entry => ({ session: crypto.randomUUID(), index: 0 });
    const stateEntry = (state: unknown): Entry | null => {
        if (!state || typeof state !== 'object') return null;
        const value = (state as Record<string, unknown>)[STATE_KEY];
        return isEntry(value) ? value : null;
    };
    const withEntry = (state: unknown, entry: Entry) => ({
        ...(state && typeof state === 'object' ? state : {}),
        [STATE_KEY]: entry,
    });
    const save = (entry: Entry) => {
        try {
            sessionStorage.setItem(STORAGE_KEY, JSON.stringify(entry));
        } catch (error) {
            console.warn('Unable to save navigation history:', error);
        }
        queueMicrotask(() => {
            if (active) onChange(entry.index > 0);
        });
    };
    const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    const current = stateEntry(history.state);
    const sameOriginReferrer = document.referrer && new URL(document.referrer).origin === location.origin;
    let entry = stored && current?.session === stored.session
        ? current
        : stored && navigation?.type === 'navigate' && sameOriginReferrer && !window.opener
            ? { session: stored.session, index: stored.index + 1 }
            : newEntry();

    originalReplace.call(history, withEntry(history.state, entry), '');
    save(entry);

    const push: History['pushState'] = function (data, unused, url) {
        const next = resetNextPush ? newEntry() : { session: entry.session, index: entry.index + 1 };
        originalPush.call(history, withEntry(data, next), unused, url);
        resetNextPush = false;
        entry = next;
        save(entry);
    };
    const replace: History['replaceState'] = function (data, unused, url) {
        originalReplace.call(history, withEntry(data, entry), unused, url);
    };
    history.pushState = push;
    history.replaceState = replace;

    const onPopState = (event: PopStateEvent) => {
        const next = stateEntry(event.state);
        entry = next?.session === entry.session ? next : newEntry();
        if (next?.session !== entry.session) {
            originalReplace.call(history, withEntry(history.state, entry), '');
        }
        resetNextPush = false;
        save(entry);
    };
    const onReset = (event: Event) => {
        entry = newEntry();
        resetNextPush = (event as CustomEvent<{ resetNextPush: boolean }>).detail.resetNextPush;
        originalReplace.call(history, withEntry(history.state, entry), '');
        save(entry);
    };
    const onMessage = (event: MessageEvent) => {
        if (event.data?.type === 'dd-notification-entry') resetNavigationHistory();
    };
    window.addEventListener('popstate', onPopState);
    window.addEventListener(RESET_EVENT, onReset);
    navigator.serviceWorker?.addEventListener('message', onMessage);

    return () => {
        active = false;
        if (history.pushState === push) history.pushState = originalPush;
        if (history.replaceState === replace) history.replaceState = originalReplace;
        window.removeEventListener('popstate', onPopState);
        window.removeEventListener(RESET_EVENT, onReset);
        navigator.serviceWorker?.removeEventListener('message', onMessage);
    };
}
