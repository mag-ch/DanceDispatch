'use client';

import Image from 'next/image';
import { useState } from 'react';

interface ThumbnailProps {
    src: string;
    alt: string;
    width: number;
    height: number;
    sizes: string;
    className?: string;
}

export default function Thumbnail({ src, alt, width, height, sizes, className }: ThumbnailProps) {
    const [failedSrc, setFailedSrc] = useState<string | null>(null);
    const unoptimized = failedSrc === src || (!src.startsWith('/') && !src.startsWith('https://'));

    return (
        <Image
            src={src}
            alt={alt}
            width={width}
            height={height}
            sizes={sizes}
            className={className}
            unoptimized={unoptimized}
            onError={() => {
                if (!unoptimized) {
                    console.warn('Thumbnail optimization failed; loading the original image.');
                    setFailedSrc(src);
                }
            }}
        />
    );
}
