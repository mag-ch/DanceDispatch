import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import ts from 'typescript';

async function loadComponent(path, modules) {
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  runInNewContext(code, { exports, require: (id) => modules[id], console });
  return exports;
}

function findElements(node, type) {
  if (!React.isValidElement(node)) return [];
  return [
    ...(node.type === type ? [node] : []),
    ...React.Children.toArray(node.props.children).flatMap((child) => findElements(child, type)),
  ];
}

async function setupVideo(play = () => Promise.resolve()) {
  const states = [];
  let index = 0;
  const video = { src: '', play };
  const react = {
    useRef: () => ({ current: video }),
    useState(initial) {
      const current = index++;
      if (!(current in states)) states[current] = initial;
      return [states[current], (value) => { states[current] = value; }];
    },
  };
  const { default: DeferredVideo, VIDEO_POSTER } = await loadComponent('../app/components/DeferredVideo.tsx', {
    react,
    'react/jsx-runtime': jsxRuntime,
  });
  const render = () => {
    index = 0;
    return DeferredVideo({ src: 'https://example.test/video.mp4' });
  };
  return { render, video, VIDEO_POSTER };
}

test('videos have a poster and no media URL until play is pressed', async () => {
  const { render, video, VIDEO_POSTER } = await setupVideo();
  const initial = render();
  const [element] = findElements(initial, 'video');
  assert.equal(element.props.src, undefined);
  assert.equal(element.props.preload, 'metadata');
  assert.equal(element.props.poster, VIDEO_POSTER);
  assert.equal(video.src, '');
  const [button] = findElements(initial, 'button');
  assert.equal(button.props['aria-label'], 'Play video');
  button.props.onClick();
  assert.equal(video.src, 'https://example.test/video.mp4');
  const [playing] = findElements(render(), 'video');
  assert.equal(playing.props.src, undefined);
  assert.equal(playing.props.controls, true);
});

test('failed playback exposes a retry without loading the video again', async () => {
  const { render } = await setupVideo(() => Promise.reject(new Error('play failed')));
  findElements(render(), 'button')[0].props.onClick();
  await new Promise((resolve) => setImmediate(resolve));
  const retry = render();
  assert.equal(findElements(retry, 'video')[0].props.src, undefined);
  assert.equal(findElements(retry, 'button')[0].props.children.props.children, 'Playback failed. Try again.');
});

test('event media list renders poster-only video previews', async () => {
  const poster = '/images/video-poster.svg';
  const component = await loadComponent('../app/components/EventMediaUpload.tsx', {
    react: {
      useState: (initial) => [initial, () => {}],
      useRef: () => ({ current: null }),
      useEffect: () => {},
      useCallback: (callback) => callback,
    },
    'react/jsx-runtime': jsxRuntime,
    'browser-image-compression': { default: () => {} },
    'lucide-react': {},
    '../providers/AuthContext': { useAuth: () => ({ session: null, loading: false }) },
    '@/lib/supabase/client': { createClient: () => ({}) },
    './Thumbnail': { default: () => null },
    './DeferredVideo': { default: () => null, VIDEO_POSTER: poster },
  });
  const tree = component.default({
    eventId: '1',
    mediaFiles: [{ url: 'https://example.test/video.mp4', type: 'video', name: 'video.mp4', path: 'video.mp4' }],
  });
  const previews = findElements(tree, 'video');
  assert.equal(previews.length, 1);
  assert.equal(previews[0].props.src, undefined);
  assert.equal(previews[0].props.preload, 'metadata');
  assert.equal(previews[0].props.poster, poster);
});
