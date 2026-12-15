'use client';

import { ArrowLeft } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCanGoBack } from '@/app/providers/NavigationHistory';

export function MobileBackButton() {
    const router = useRouter();
    const canGoBack = useCanGoBack();

    if (!canGoBack) return null;

    return (
        <button
            type="button"
            onClick={() => router.back()}
            className="shrink-0 rounded-full p-1.5 text-white/70 transition hover:bg-white/10 hover:text-white md:hidden"
            aria-label="Go back"
        >
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
        </button>
    );
}
