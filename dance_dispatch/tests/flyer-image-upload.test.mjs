import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import sharp from 'sharp';
import ts from 'typescript';

async function loadImageUpload() {
  const source = await readFile(new URL('../lib/image-upload.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  runInNewContext(code, { exports, require: () => ({ default: sharp }), Buffer });
  return exports;
}

async function setup() {
  const uploads = [];
  const storage = {
    async upload(path, data, options) {
      uploads.push({ path, data, options });
      return { data: { path }, error: null };
    },
    getPublicUrl(path) {
      return { data: { publicUrl: `https://example.test/${path}` } };
    },
  };
  const modules = {
    'next/server': { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200 }) } },
    '@/lib/auth-helpers': { requireAuth: async () => ({ id: 'user-id' }) },
    '@/lib/supabase/server': { createClient: async () => ({ storage: { from: () => storage } }) },
    '@/lib/image-upload': await loadImageUpload(),
  };
  const source = await readFile(new URL('../app/api/flyer-image/route.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  runInNewContext(code, { exports, require: (id) => modules[id], Buffer, File, console });
  const post = (file) => exports.POST({ formData: async () => ({ get: () => file }) });
  return { post, uploads };
}

test('uploads a resized WebP with the right path and content type', async () => {
  const { post, uploads } = await setup();
  const source = await readFile(new URL('../public/images/default_events.jpg', import.meta.url));
  const original = await sharp(source).resize(2400, 1800).jpeg({ quality: 95 }).toBuffer();
  const response = await post(new File([original], 'My Flyer.jpg', { type: 'image/jpeg' }));

  assert.equal(response.status, 200);
  assert.equal(uploads.length, 1);
  const upload = uploads[0];
  const metadata = await sharp(upload.data).metadata();
  assert.match(upload.path, /^user-id\/\d+-my-flyer\.webp$/);
  assert.equal(upload.options.contentType, 'image/webp');
  assert.equal(metadata.format, 'webp');
  assert.equal(metadata.width, 1600);
  assert.equal(metadata.height, 1200);
  assert.ok(upload.data.length < original.length * 0.25, 'representative flyer should be at least 75% smaller');
  assert.equal(response.body.imageUrl, `https://example.test/${upload.path}`);
});

test('keeps animated GIF frames, timing and loop when converting to WebP', async () => {
  const { post, uploads } = await setup();
  const width = 320;
  const height = 320;
  const pixels = Buffer.alloc(width * height * 2 * 3);
  for (let y = 0; y < height * 2; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 3;
      const frameOffset = y >= height ? 73 : 0;
      pixels[offset] = (x + y + frameOffset) % 256;
      pixels[offset + 1] = (x * 3 + y + frameOffset) % 256;
      pixels[offset + 2] = (x + y * 5 + frameOffset) % 256;
    }
  }
  const gif = await sharp(pixels, { raw: { width, height: height * 2, channels: 3, pageHeight: height } })
    .gif({ delay: [120, 240], loop: 2 }).toBuffer();

  const response = await post(new File([gif], 'animated.gif', { type: 'image/gif' }));
  assert.equal(response.status, 200);
  assert.equal(uploads[0].options.contentType, 'image/webp');
  assert.ok(uploads[0].data.length < gif.length);
  const metadata = await sharp(uploads[0].data, { animated: true }).metadata();
  assert.equal(metadata.pages, 2);
  assert.deepEqual(metadata.delay, [120, 240]);
  assert.equal(metadata.loop, 2);
});

test('retains the original format when conversion would increase its size', async () => {
  const { post, uploads } = await setup();
  const gif = await sharp({ create: { width: 1, height: 1, channels: 3, background: 'red' } }).gif().toBuffer();
  const response = await post(new File([gif], 'tiny.gif', { type: 'image/gif' }));
  assert.equal(response.status, 200);
  assert.match(uploads[0].path, /-tiny\.gif$/);
  assert.equal(uploads[0].options.contentType, 'image/gif');
  assert.deepEqual(uploads[0].data, gif);
});

test('rejects invalid and oversized images without uploading them', async () => {
  const { post, uploads } = await setup();
  const invalid = await post(new File(['not an image'], 'bad.jpg', { type: 'image/jpeg' }));
  assert.equal(invalid.status, 400);
  const oversized = await post(new File([Buffer.alloc(5 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' }));
  assert.equal(oversized.status, 400);
  assert.equal(uploads.length, 0);
});

async function setupProfile({ updateError = null } = {}) {
  const uploads = [];
  const removals = [];
  const updates = [];
  const storage = {
    async upload(path, data, options) {
      uploads.push({ path, data, options });
      return { data: { path }, error: null };
    },
    getPublicUrl(path) {
      return { data: { publicUrl: `https://example.test/storage/v1/object/public/profile_pictures/${path}` } };
    },
    async remove(paths) {
      removals.push(paths);
      return { error: null };
    },
  };
  const profileTable = {
    select: () => ({
      eq: () => ({
        single: async () => ({ data: { profile_picture: 'https://example.test/storage/v1/object/public/profile_pictures/user-id/old.jpg' }, error: null }),
      }),
    }),
    update: (values) => ({
      eq: async () => {
        updates.push(values);
        return { error: updateError };
      },
    }),
  };
  const modules = {
    'next/server': { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200 }) } },
    '@/lib/auth-helpers': { requireAuth: async () => ({ id: 'user-id' }) },
    '@/lib/supabase/server': { createClient: async () => ({ storage: { from: () => storage }, from: () => profileTable }) },
    '@/lib/image-upload': await loadImageUpload(),
  };
  const source = await readFile(new URL('../app/api/profile-picture/route.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  runInNewContext(code, {
    exports, require: (id) => modules[id], Buffer, File, console,
    process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://example.test' } }, URL,
  });
  const post = (file) => exports.POST({ formData: async () => ({ get: () => file }) });
  return { post, uploads, removals, updates };
}

test('compresses profile pictures to 400px and replaces the previous upload', async () => {
  const { post, uploads, removals, updates } = await setupProfile();
  const source = await readFile(new URL('../public/images/default_users.jpg', import.meta.url));
  const original = await sharp(source).jpeg({ quality: 95 }).toBuffer();
  const response = await post(new File([original], 'My Photo.jpg', { type: 'image/jpeg' }));
  assert.equal(response.status, 200);
  const upload = uploads[0];
  const metadata = await sharp(upload.data).metadata();
  assert.equal(metadata.width, 400);
  assert.ok(metadata.height <= 400);
  assert.ok(upload.data.length < original.length);
  assert.match(upload.path, /^user-id\/\d+-my-photo\.webp$/);
  assert.equal(upload.options.contentType, 'image/webp');
  assert.equal(updates[0].profile_picture, response.body.profilePicture);
  assert.equal(removals[0][0], 'user-id/old.jpg');
});

test('enforces the profile size limit even if the original is smaller', async () => {
  const { post, uploads } = await setupProfile();
  const gif = await sharp({ create: { width: 401, height: 1, channels: 3, background: 'red' } }).gif().toBuffer();
  const response = await post(new File([gif], 'wide.gif', { type: 'image/gif' }));
  assert.equal(response.status, 200);
  assert.ok(uploads[0].data.length > gif.length);
  const metadata = await sharp(uploads[0].data).metadata();
  assert.equal(metadata.width, 400);
  assert.equal(metadata.height, 1);
});

test('profile compression preserves animated frames and timing', async () => {
  const { post, uploads } = await setupProfile();
  const pixels = Buffer.alloc(500 * 4 * 3);
  pixels.fill(255, 0, 500 * 2 * 3);
  const gif = await sharp(pixels, { raw: { width: 500, height: 4, channels: 3, pageHeight: 2 } })
    .gif({ delay: [120, 240], loop: 2 }).toBuffer();
  const response = await post(new File([gif], 'animated.gif', { type: 'image/gif' }));
  assert.equal(response.status, 200);
  const metadata = await sharp(uploads[0].data, { animated: true }).metadata();
  assert.equal(metadata.width, 400);
  assert.ok(metadata.pageHeight <= 400);
  assert.equal(metadata.pages, 2);
  assert.deepEqual(metadata.delay, [120, 240]);
  assert.equal(metadata.loop, 2);
});

test('rejects invalid profile pictures and cleans up a failed profile update', async () => {
  const invalidSetup = await setupProfile();
  const invalid = await invalidSetup.post(new File(['not an image'], 'bad.jpg', { type: 'image/jpeg' }));
  assert.equal(invalid.status, 400);
  assert.equal(invalidSetup.uploads.length, 0);
  assert.equal(invalidSetup.updates.length, 0);

  const failedSetup = await setupProfile({ updateError: { message: 'update failed' } });
  const gif = await sharp({ create: { width: 1, height: 1, channels: 3, background: 'red' } }).gif().toBuffer();
  const failed = await failedSetup.post(new File([gif], 'tiny.gif', { type: 'image/gif' }));
  assert.equal(failed.status, 500);
  assert.equal(failedSetup.removals.length, 1);
  assert.equal(failedSetup.removals[0][0], failedSetup.uploads[0].path);
});
