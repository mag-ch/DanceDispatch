'use client';

import { useEffect, useState } from 'react';
import { useAuth } from '@/app/providers/AuthContext';

type PendingState = {
    userId: string;
    target: string;
    submittedAt: string | null;
    error: string | null;
};

export default function PendingEditNotice({ kind, id, refreshKey }: {
    kind: 'host' | 'venue';
    id: string;
    refreshKey: number;
}) {
    const { session } = useAuth();
    const userId = session?.user.id;
    const target = `${kind}:${id}`;
    const [state, setState] = useState<PendingState | null>(null);

    useEffect(() => {
        if (!userId) return;
        let controller: AbortController | undefined;
        const loadPending = async () => {
            controller?.abort();
            const current = new AbortController();
            controller = current;
            try {
                const params = new URLSearchParams({ kind, id });
                const response = await fetch(`/api/edit-requests/pending?${params}`, {
                    cache: 'no-store',
                    signal: current.signal,
                });
                const data = await response.json() as { submittedAt?: unknown; error?: string };
                if (!response.ok) throw new Error(data.error ?? 'Failed to load pending edit');
                if (data.submittedAt !== null &&
                    (typeof data.submittedAt !== 'string' || !Number.isFinite(Date.parse(data.submittedAt)))) {
                    throw new Error('Invalid pending edit response');
                }
                if (!current.signal.aborted) {
                    setState({ userId, target, submittedAt: data.submittedAt, error: null });
                }
            } catch (error) {
                if (!current.signal.aborted) {
                    setState({ userId, target, submittedAt: null, error: error instanceof Error ? error.message : 'Failed to load pending edit' });
                }
            }
        };
        void loadPending();
        const interval = window.setInterval(loadPending, 30000);
        window.addEventListener('focus', loadPending);
        return () => {
            controller?.abort();
            window.clearInterval(interval);
            window.removeEventListener('focus', loadPending);
        };
    }, [userId, kind, id, target, refreshKey]);

    if (!userId || state?.userId !== userId || state.target !== target) return null;
    if (state.error) return <p role="alert" className="mx-auto max-w-6xl px-4 pt-4 text-sm text-red-500">{state.error}</p>;
    if (!state.submittedAt) return null;
    return (
        <p role="status" className="mx-auto max-w-6xl px-4 pt-4 text-sm text-text">
            Your edit submitted {new Date(state.submittedAt).toLocaleString()} is pending approval.
        </p>
    );
}
