'use client';

import { useRef, useState } from 'react';

export const VIDEO_POSTER = '/images/video-poster.svg';

interface DeferredVideoProps {
    src: string;
    className?: string;
}

export default function DeferredVideo({ src, className }: DeferredVideoProps) {
    const videoRef = useRef<HTMLVideoElement>(null);
    const [started, setStarted] = useState(false);
    const [error, setError] = useState(false);

    const startPlayback = () => {
        const video = videoRef.current;
        if (!video) return;

        setError(false);
        video.src = src;
        setStarted(true);
        video.play().catch((playbackError: unknown) => {
            console.error('Video playback failed:', playbackError);
            setError(true);
            setStarted(false);
        });
    };

    return (
        <div className="relative flex h-full w-full items-center justify-center">
            <video
                ref={videoRef}
                className={className}
                controls={started}
                playsInline
                preload="metadata"
                poster={VIDEO_POSTER}
            />
            {!started && (
                <button type="button" onClick={startPlayback} className="absolute inset-0 w-full h-full cursor-pointer" aria-label="Play video">
                    {error && <span className="rounded bg-black/80 p-2 text-sm text-white">Playback failed. Try again.</span>}
                </button>
            )}
        </div>
    );
}
