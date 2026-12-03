import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import * as jsxRuntime from 'react/jsx-runtime';
import ts from 'typescript';
import { getImageProps } from 'next/image.js';

async function setup() {
  let state = null;
  const Image = () => null;
  const warnings = [];
  const modules = {
    'react/jsx-runtime': jsxRuntime,
    react: { useState: () => [state, (value) => { state = value; }] },
    'next/image': { default: Image },
  };
  const source = await readFile(new URL('../app/components/Thumbnail.tsx', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  runInNewContext(code, { exports, require: (id) => modules[id], console: { warn: (...args) => warnings.push(args) } });
  return { Thumbnail: exports.default, Image, warnings };
}

const props = {
  src: 'https://example.supabase.co/storage/v1/object/public/flyers/event.jpg',
  alt: 'Event',
  width: 96,
  height: 96,
  sizes: '96px',
};

test('thumbnail requests a size-appropriate Next.js optimized image', async () => {
  const { Thumbnail, Image } = await setup();
  const element = Thumbnail(props);
  assert.equal(element.type, Image);
  assert.equal(element.props.unoptimized, false);
  const { props: image } = getImageProps({ ...element.props, src: '/images/default_events.jpg' });
  assert.match(image.src, /\/_next\/image\?/);
  assert.match(image.srcSet, /w=96/);
  assert.equal(image.sizes, '96px');
});

test('failed optimization falls back to the original and a new source can be optimized', async () => {
  const { Thumbnail, warnings } = await setup();
  Thumbnail(props).props.onError();
  assert.equal(Thumbnail(props).props.unoptimized, true);
  Thumbnail(props).props.onError();
  assert.equal(warnings.length, 1);
  assert.equal(Thumbnail({ ...props, src: 'https://example.com/other.jpg' }).props.unoptimized, false);
});

test('unsupported HTTP sources retain their original URL', async () => {
  const { Thumbnail } = await setup();
  assert.equal(Thumbnail({ ...props, src: 'http://example.com/image.jpg' }).props.unoptimized, true);
});

test('local profile picture previews retain their blob URL', async () => {
  const { Thumbnail } = await setup();
  const element = Thumbnail({ ...props, src: 'blob:https://example.com/preview' });
  assert.equal(element.props.unoptimized, true);
  const { props: image } = getImageProps(element.props);
  assert.equal(image.src, 'blob:https://example.com/preview');
});
