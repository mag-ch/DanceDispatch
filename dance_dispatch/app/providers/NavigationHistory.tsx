'use client';

import { createContext, useContext, useEffect, useState } from 'react';
import { trackNavigationHistory } from '@/lib/navigation-history';

const NavigationHistoryContext = createContext(false);

export function NavigationHistoryProvider({ children }: { children: React.ReactNode }) {
    const [canGoBack, setCanGoBack] = useState(false);

    useEffect(() => trackNavigationHistory(setCanGoBack), []);

    return (
        <NavigationHistoryContext.Provider value={canGoBack}>
            {children}
        </NavigationHistoryContext.Provider>
    );
}

export function useCanGoBack() {
    return useContext(NavigationHistoryContext);
}
