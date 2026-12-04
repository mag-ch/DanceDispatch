export async function transcodeToMp4(file: File): Promise<File> {
    const { FFmpeg } = await import('@ffmpeg/ffmpeg');
    const { fetchFile, toBlobURL } = await import('@ffmpeg/util');
    const ffmpeg = new FFmpeg();
    const base = 'https://unpkg.com/@ffmpeg/core@0.12.10/dist/umd';
    let coreURL: string | undefined;
    let wasmURL: string | undefined;

    try {
        coreURL = await toBlobURL(`${base}/ffmpeg-core.js`, 'text/javascript');
        wasmURL = await toBlobURL(`${base}/ffmpeg-core.wasm`, 'application/wasm');
        await ffmpeg.load({ coreURL, wasmURL });

        const inputName = `input.${file.name.split('.').pop() || 'mp4'}`;
        await ffmpeg.writeFile(inputName, await fetchFile(file));
        const code = await ffmpeg.exec([
            '-i', inputName,
            '-vf', 'scale=w=min(1280\\,iw):h=min(1280\\,ih):force_original_aspect_ratio=decrease:force_divisible_by=2',
            '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-pix_fmt', 'yuv420p',
            '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart',
            'output.mp4',
        ]);
        if (code !== 0) throw new Error('Video conversion failed.');
        const data = await ffmpeg.readFile('output.mp4');
        if (typeof data === 'string') throw new Error('Video conversion returned invalid data.');
        const baseName = file.name.replace(/\.[^.]+$/, '');
        return new File([new Uint8Array(data)], `${baseName}.mp4`, { type: 'video/mp4' });
    } finally {
        ffmpeg.terminate();
        if (coreURL) URL.revokeObjectURL(coreURL);
        if (wasmURL) URL.revokeObjectURL(wasmURL);
    }
}
