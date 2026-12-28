import 'reflect-metadata';
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import * as blob from '@vercel/blob';
import { MediaService } from '../src/media/media.service';
import { createApp } from '../src/bootstrap';
import { Database } from '../src/common/database.service';
import { hashSync } from 'bcryptjs';
import sharp from 'sharp';
import { AuthService } from '../src/auth/auth.service';
import { mkdir, mkdtemp, rm, writeFile, unlink } from 'node:fs/promises';
import { join, dirname } from 'node:path';

let app: INestApplication;
let db: Database;
let admin: string;
let buyer: string;
let other: string;
let productId: number;
let variantId: number;
let buyerId: string;
const run = randomUUID();
let testMediaDir: string;
const password = 'Local-test-password!123';
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
before(async () => {
  if (
    !process.env.TEST_DATABASE_URL ||
    !new URL(process.env.TEST_DATABASE_URL).pathname.endsWith('_test')
  )
    throw new Error('Dedicated TEST_DATABASE_URL ending in _test required');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  await mkdir('work/api-test-media', { recursive: true });
  testMediaDir = await mkdtemp('work/api-test-media/run-');
  process.env.MEDIA_DIR = testMediaDir;
  // Never send integration test images to a linked production store.
  delete process.env.BLOB_STORE_ID;
  delete process.env.VERCEL;
  app = await createApp();
  await app.init();
  if (app.getHttpAdapter().getType() === 'fastify')
    await app.getHttpAdapter().getInstance().ready();
  db = app.get(Database);
});
test('Fastify serves the existing HTTP contract with CORS and normalized parser errors', async () => {
  assert.equal(app.getHttpAdapter().getType(), 'fastify');
  const preflight = await request(app.getHttpServer())
    .options('/api/v1/users/me')
    .set('Origin', 'http://localhost:5173')
    .set('Access-Control-Request-Method', 'PATCH')
    .expect(204);
  assert.ok(preflight.headers['access-control-allow-methods'].includes('PATCH'));
  const invalid = await request(app.getHttpServer())
    .post('/api/v1/auth/login')
    .set('Content-Type', 'application/json')
    .send('{invalid')
    .expect(400);
  assert.equal(invalid.body.requestId, invalid.headers['x-request-id']);
  const large = await request(app.getHttpServer())
    .post('/api/v1/auth/login')
    .set('Content-Type', 'application/json')
    .send(JSON.stringify({ value: 'a'.repeat(1024 * 1024) }))
    .expect(413);
  assert.equal(large.body.requestId, large.headers['x-request-id']);
});
after(async () => {
  if (app) await app.close();
  if (testMediaDir) await rm(testMediaDir, { recursive: true, force: true });
});
test('registration rejects privilege injection and creates an owned empty cart', async () => {
  await request(app.getHttpServer())
    .post('/api/v1/auth/register')
    .send({
      email: `${run}-inject@example.test`,
      username: `inject-${run}`,
      fullName: 'Test',
      password,
      role: 'ADMIN',
    })
    .expect(400);
  for (const name of ['admin', 'buyer', 'other']) {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        email: `${run}-${name}@example.test`,
        username: `${name}-${run}`,
        fullName: name,
        password,
      })
      .expect(201);
    assert.equal(response.body.user.role, 'CUSTOMER');
    assert.ok(response.body.accessToken);
    if (name === 'buyer') {
      buyer = response.body.accessToken;
      buyerId = response.body.user.id;
    }
    if (name === 'other') other = response.body.accessToken;
    if (name === 'admin') {
      await db.user.update({ where: { id: response.body.user.id }, data: { role: 'ADMIN' } });
      admin = response.body.accessToken;
    }
  }
  const cart = await request(app.getHttpServer()).get('/api/v1/cart').set(auth(buyer)).expect(200);
  assert.deepEqual(cart.body.cartItems, []);
  await request(app.getHttpServer()).get('/api/v1/admin/users').set(auth(buyer)).expect(403);
  await request(app.getHttpServer())
    .patch('/api/v1/users/me')
    .set(auth(buyer))
    .send({ fullName: null })
    .expect(400);
});
test('catalog normalizes variants, enforces money/option validation and zero initial stock', async () => {
  const category = await request(app.getHttpServer())
    .post('/api/v1/admin/categories')
    .set(auth(admin))
    .send({ title: `Test ${run}`, slug: `test-${run}` })
    .expect(201);
  const product = await request(app.getHttpServer())
    .post('/api/v1/admin/products')
    .set(auth(admin))
    .send({
      title: 'A product',
      categoryId: category.body.id,
      price: '19.99',
      discount: 15,
      shippingLeadDays: 2,
      options: [{ name: 'color', values: ['red', 'blue'] }],
      imageIds: [],
    })
    .expect(201);
  productId = product.body.id;
  variantId = product.body.variants[0].id;
  assert.equal(product.body.price, '19.99');
  assert.equal(product.body.category.titleFa, null);
  assert.equal(product.body.variants.length, 2);
  assert.equal(product.body.isAvailable, false);
  await request(app.getHttpServer())
    .post('/api/v1/admin/products')
    .set(auth(admin))
    .send({ title: 'Invalid', categoryId: category.body.id, price: '1.999', options: [] })
    .expect(400);
  await request(app.getHttpServer())
    .post('/api/v1/admin/variants/' + variantId + '/inventory')
    .set(auth(admin))
    .send({ delta: 3, reason: 'Test initial stock' })
    .expect(201);
  const detail = await request(app.getHttpServer())
    .get(`/api/v1/products/${productId}`)
    .expect(200);
  assert.equal(detail.body.isAvailable, true);
});
test('category translations are searchable, optional and stable across product reads', async () => {
  const api = request(app.getHttpServer());
  const path = '/api/v1/admin/categories';
  const slug = 'accessories-' + run;
  const title = 'Accessories ' + run;
  const titleFa = 'لوازم جانبی ' + run;
  const first = await api.post(path).set(auth(admin)).send({ title, titleFa, slug }).expect(201);
  const id = first.body.id;
  assert.equal(first.body.titleFa, titleFa);
  const patch = () => api.patch(path + '/' + id).set(auth(admin));
  await api
    .patch(path + '/' + id)
    .set(auth(buyer))
    .send({ titleFa: null })
    .expect(403);
  for (const invalid of ['', '   ', true, 'آ'.repeat(201)]) {
    await patch().send({ titleFa: invalid }).expect(400);
  }
  await patch().send({ title: null }).expect(400);
  const updated = await patch()
    .send({ title: title + ' updated' })
    .expect(200);
  assert.equal(updated.body.titleFa, titleFa);
  for (const adminView of [false, true]) {
    const list = () => (adminView ? api.get(path).set(auth(admin)) : api.get('/api/v1/categories'));
    for (const search of [titleFa, title.toLowerCase()]) {
      const match = await list().query({ search, limit: 1 }).expect(200);
      assert.equal(match.body.meta.total, 1);
      assert.equal(match.body.data[0].id, id);
      assert.equal(match.body.data[0].titleFa, titleFa);
    }
  }
  const created = await api
    .post('/api/v1/admin/products')
    .set(auth(admin))
    .send({ title: 'Test', price: '1.00', categoryId: id })
    .expect(201);
  assert.equal(created.body.category.titleFa, titleFa);
  const translation = 'وسایل جانبی ' + run;
  const revised = await patch().send({ titleFa: translation }).expect(200);
  assert.equal(revised.body.slug, slug);
  assert.equal(revised.body.title, title + ' updated');
  const list = await api.get('/api/v1/products').query({ category: slug }).expect(200);
  assert.equal(list.body.data[0].category.titleFa, translation);
  const item = '/api/v1/products/' + created.body.id;
  assert.equal((await api.get(item).expect(200)).body.category.titleFa, translation);
  const cleared = await patch().send({ titleFa: null }).expect(200);
  assert.equal(cleared.body.titleFa, null);
  const after = await api.get(item).expect(200);
  assert.equal(after.body.category.titleFa, null);
  assert.equal(after.body.category.slug, slug);
  const missing = await api.get(path).set(auth(admin)).query({ search: translation }).expect(200);
  assert.equal(missing.body.meta.total, 0);
});

test('catalog applies the inclusive payable price range before counting and paginating', async () => {
  const slug = `prices-${run}`;
  const category = await db.category.create({ data: { title: 'Price filter test', slug } });
  const base = { categoryId: category.id, price: '44.96' };
  const inStock = { create: { signature: '{}', stock: 1 } };
  const regular = await db.product.create({
    data: { ...base, title: 'Regular', variants: inStock },
  });
  const discounted = await db.product.create({
    data: { ...base, title: 'Discounted', price: '49.95', discount: 10, variants: inStock },
  });
  await db.product.create({ data: { ...base, title: 'Out of stock' } });
  await db.product.create({
    data: { ...base, title: 'Archived', archivedAt: new Date(), variants: inStock },
  });
  const outside = await db.product.create({
    data: { ...base, title: 'Below the range', price: '44.95', variants: inStock },
  });

  const query = {
    category: slug,
    minPrice: '44.96',
    maxPrice: '44.96',
    available: 'true',
    sort: 'default',
    limit: 1,
  };
  const route = () => request(app.getHttpServer()).get('/api/v1/products');
  const first = await route().query(query).expect(200);
  assert.deepEqual(first.body.meta, { page: 1, limit: 1, total: 2, totalPages: 2 });
  assert.equal(first.body.data[0].id, discounted.id);
  assert.equal(first.body.data[0].price, '49.95');
  assert.equal('payablePrice' in first.body.data[0], false);
  const second = await route()
    .query({ ...query, page: 2 })
    .expect(200);
  assert.equal(second.body.data[0].id, regular.id);

  const cheaper = await route()
    .query({ category: slug, maxPrice: '44.95', available: 'true' })
    .expect(200);
  assert.deepEqual(
    cheaper.body.data.map(({ id }: { id: number }) => id),
    [outside.id],
  );
  const moreExpensive = await route().query({ category: slug, minPrice: '44.97' }).expect(200);
  assert.equal(moreExpensive.body.meta.total, 0);

  const invalid = await route().query({ minPrice: '50', maxPrice: '49.99' }).expect(400);
  assert.equal(invalid.body.code, 'INVALID_PRICE_RANGE');
  await route().query({ minPrice: '-0.01' }).expect(400);
  await route().query({ maxPrice: '0.001' }).expect(400);

  await db.product.update({ where: { id: discounted.id }, data: { discount: 0 } });
  const updated = await route().query(query).expect(200);
  assert.equal(updated.body.meta.total, 1);
  assert.equal(updated.body.data[0].id, regular.id);
});
test('checkout ignores no client money and is atomic and idempotent', async () => {
  await request(app.getHttpServer())
    .post('/api/v1/orders')
    .set(auth(buyer))
    .set('Idempotency-Key', randomUUID())
    .send({ total: '0.01', userId: buyerId })
    .expect(400);
  await request(app.getHttpServer())
    .post('/api/v1/cart/items')
    .set(auth(buyer))
    .send({ variantId, quantity: 2, price: '0.01' })
    .expect(400);
  await request(app.getHttpServer())
    .post('/api/v1/cart/items')
    .set(auth(buyer))
    .send({ variantId, quantity: 2 })
    .expect(201);
  const key = randomUUID();
  const responses = await Promise.all(
    [1, 2].map(() =>
      request(app.getHttpServer())
        .post('/api/v1/orders')
        .set(auth(buyer))
        .set('Idempotency-Key', key)
        .send({}),
    ),
  );
  assert.deepEqual(
    responses.map((x) => x.status),
    [201, 201],
  );
  assert.equal(responses[0].body.id, responses[1].body.id);
  assert.equal(responses[0].body.total, '33.98');
  assert.equal((await db.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stock, 1);
  await request(app.getHttpServer())
    .get(`/api/v1/orders/${responses[0].body.id}`)
    .set(auth(other))
    .expect(404);
  const cart = await request(app.getHttpServer()).get('/api/v1/cart').set(auth(buyer)).expect(200);
  assert.deepEqual(cart.body.cartItems, []);
  await request(app.getHttpServer())
    .patch(`/api/v1/admin/orders/${responses[0].body.id}/status`)
    .set(auth(admin))
    .send({ status: 'CANCELLED' })
    .expect(200);
  await request(app.getHttpServer())
    .patch(`/api/v1/admin/orders/${responses[0].body.id}/status`)
    .set(auth(admin))
    .send({ status: 'CANCELLED' })
    .expect(200);
  assert.equal((await db.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stock, 3);
});
test('two customers competing for the last item cannot oversell', async () => {
  await request(app.getHttpServer())
    .post(`/api/v1/admin/variants/${variantId}/inventory`)
    .set(auth(admin))
    .send({ delta: -2, reason: 'Keep final item for concurrency test' })
    .expect(201);
  for (const token of [buyer, other])
    await request(app.getHttpServer())
      .post('/api/v1/cart/items')
      .set(auth(token))
      .send({ variantId, quantity: 1 })
      .expect(201);
  const results = await Promise.all(
    [buyer, other].map((token) =>
      request(app.getHttpServer())
        .post('/api/v1/orders')
        .set(auth(token))
        .set('Idempotency-Key', randomUUID())
        .send({}),
    ),
  );
  assert.deepEqual(results.map((x) => x.status).sort(), [201, 409]);
  assert.equal((await db.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stock, 0);
  const loser = results[0].status === 409 ? buyer : other;
  const cart = await request(app.getHttpServer()).get('/api/v1/cart').set(auth(loser)).expect(200);
  assert.equal(cart.body.cartItems.length, 1);
});
test('reviews remain private until moderated and rating comes from approved reviews', async () => {
  const review = await request(app.getHttpServer())
    .post('/api/v1/reviews')
    .set(auth(buyer))
    .send({ productId, content: 'A useful review', rating: 5 })
    .expect(201);
  let listing = await request(app.getHttpServer())
    .get(`/api/v1/products/${productId}/reviews`)
    .expect(200);
  assert.equal(listing.body.meta.total, 0);
  await request(app.getHttpServer())
    .patch(`/api/v1/admin/reviews/${review.body.id}`)
    .set(auth(admin))
    .send({ approved: true })
    .expect(200);
  listing = await request(app.getHttpServer())
    .get(`/api/v1/products/${productId}/reviews`)
    .expect(200);
  assert.equal(listing.body.meta.total, 1);
  const product = await request(app.getHttpServer())
    .get(`/api/v1/products/${productId}`)
    .expect(200);
  assert.equal(product.body.rating, '5.00');
});
test('refresh reuse revokes the entire family including issued access tokens', async () => {
  const login = await request(app.getHttpServer())
    .post('/api/v1/auth/login')
    .send({ email: `${run}-buyer@example.test`, password })
    .expect(200);
  const next = await request(app.getHttpServer())
    .post('/api/v1/auth/refresh')
    .send({ refreshToken: login.body.refreshToken })
    .expect(200);
  await request(app.getHttpServer())
    .post('/api/v1/auth/refresh')
    .send({ refreshToken: login.body.refreshToken })
    .expect(401);
  await request(app.getHttpServer())
    .post('/api/v1/auth/refresh')
    .send({ refreshToken: next.body.refreshToken })
    .expect(401);
  await request(app.getHttpServer())
    .get('/api/v1/users/me')
    .set(auth(next.body.accessToken))
    .expect(401);
});
test('legacy bcrypt passwords upgrade after successful login', async () => {
  const email = `${run}-legacy@example.test`;
  const user = await db.user.create({
    data: {
      email,
      username: `legacy-${run}`,
      fullName: 'Legacy',
      passwordHash: hashSync(password, 4),
    },
  });
  await request(app.getHttpServer())
    .post('/api/v1/auth/login')
    .send({ email, password })
    .expect(200);
  assert.ok(
    (await db.user.findUniqueOrThrow({ where: { id: user.id } })).passwordHash.startsWith(
      '$argon2id$',
    ),
  );
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: buyerId } })).active, true);
});
test('safe uploads reject executable files, cross-user avatar access and bad signatures', async () => {
  await request(app.getHttpServer())
    .post('/api/v1/media/avatar')
    .set(auth(buyer))
    .attach('file', Buffer.from('<script>bad</script>'), {
      filename: 'bad.png',
      contentType: 'image/png',
    })
    .expect(400);
  await request(app.getHttpServer())
    .post('/api/v1/media/images')
    .set(auth(buyer))
    .attach('file', Buffer.from('bad'), { filename: 'bad.png', contentType: 'image/png' })
    .expect(403);
});
test('API validates bounded identifiers, nonblank titles, null updates and pagination', async () => {
  await request(app.getHttpServer()).get('/api/v1/products/99999999999999999').expect(400);
  await request(app.getHttpServer()).get('/api/v1/products/0/reviews').expect(400);
  await request(app.getHttpServer()).get('/api/v1/products?limit=101').expect(400);
  await request(app.getHttpServer())
    .patch(`/api/v1/admin/products/${productId}`)
    .set(auth(admin))
    .send({ title: null })
    .expect(400);
  const product = await db.product.findUniqueOrThrow({ where: { id: productId } });
  await request(app.getHttpServer())
    .post('/api/v1/admin/products')
    .set(auth(admin))
    .send({ title: '   ', categoryId: product.categoryId, price: '1.00' })
    .expect(400);
});
test('concurrent cart increments do not lose updates and multi-item failure rolls back earlier stock', async () => {
  await request(app.getHttpServer()).delete('/api/v1/cart').set(auth(buyer)).expect(200);
  const categoryId = (await db.product.findUniqueOrThrow({ where: { id: productId } })).categoryId;
  const first = await db.product.create({
    data: {
      title: 'Rollback first',
      categoryId,
      price: '3.33',
      variants: { create: { signature: '{}', stock: 3 } },
    },
    include: { variants: true },
  });
  const second = await db.product.create({
    data: {
      title: 'Rollback last',
      categoryId,
      price: '1.00',
      variants: { create: { signature: '{}', stock: 1 } },
    },
    include: { variants: true },
  });
  const firstId = first.variants[0].id;
  const secondId = second.variants[0].id;
  const increments = await Promise.all(
    [1, 2].map(() =>
      request(app.getHttpServer())
        .post('/api/v1/cart/items')
        .set(auth(buyer))
        .send({ variantId: firstId, quantity: 1 }),
    ),
  );
  assert.deepEqual(
    increments.map((r) => r.status),
    [201, 201],
  );
  const cart = await request(app.getHttpServer()).get('/api/v1/cart').set(auth(buyer)).expect(200);
  assert.equal(cart.body.cartItems[0].quantity, 2);
  await request(app.getHttpServer())
    .post('/api/v1/cart/items')
    .set(auth(buyer))
    .send({ variantId: secondId, quantity: 1 })
    .expect(201);
  await request(app.getHttpServer())
    .post(`/api/v1/admin/variants/${secondId}/inventory`)
    .set(auth(admin))
    .send({ delta: -1, reason: 'Item unavailable after cart update' })
    .expect(201);
  await request(app.getHttpServer())
    .post('/api/v1/orders')
    .set(auth(buyer))
    .set('Idempotency-Key', randomUUID())
    .send({})
    .expect(409);
  assert.equal((await db.productVariant.findUniqueOrThrow({ where: { id: firstId } })).stock, 3);
  assert.equal(await db.cartItem.count({ where: { cart: { userId: buyerId } } }), 2);
  assert.equal(
    await db.inventoryMovement.count({ where: { variantId: firstId, type: 'SALE' } }),
    0,
  );
});
test('valid avatar uploads become immutable local WebP and cannot change another profile', async () => {
  const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#ff0000' } })
    .png()
    .toBuffer();
  const uploaded = await request(app.getHttpServer())
    .post('/api/v1/media/avatar')
    .set(auth(buyer))
    .attach('file', png, { filename: 'test.png', contentType: 'image/png' })
    .expect(201);
  assert.equal(uploaded.body.mimeType, 'image/webp');
  const me = await request(app.getHttpServer())
    .get('/api/v1/users/me')
    .set(auth(buyer))
    .expect(200);
  assert.equal(me.body.avatar.id, uploaded.body.id);
  const someoneElse = await request(app.getHttpServer())
    .get('/api/v1/users/me')
    .set(auth(other))
    .expect(200);
  assert.equal(someoneElse.body.avatar, null);
  const media = await request(app.getHttpServer())
    .get(new URL(uploaded.body.url).pathname)
    .expect(200);
  assert.equal(me.headers['cross-origin-resource-policy'], 'same-origin');
  assert.equal(media.headers['cross-origin-resource-policy'], 'cross-origin');
  assert.equal(media.headers['content-type'], 'image/webp');
  assert.equal(media.headers['x-content-type-options'], 'nosniff');
  assert.equal(media.body.subarray(0, 4).toString(), 'RIFF');
  const api = request(app.getHttpServer());
  const remove = () => api.delete('/api/v1/users/me/avatar');
  await remove().expect(401);
  await remove().set(auth(other)).expect(200);
  const unchanged = await api.get('/api/v1/users/me').set(auth(buyer)).expect(200);
  assert.equal(unchanged.body.avatar.id, uploaded.body.id);
  const cleared = await remove().set(auth(buyer)).expect(200);
  assert.equal(cleared.body.id, buyerId);
  assert.equal(cleared.body.avatar, null);
  const reloaded = await api.get('/api/v1/users/me').set(auth(buyer)).expect(200);
  assert.equal(reloaded.body.avatar, null);
  await api.get(new URL(uploaded.body.url).pathname).expect(200);
});
test('Blob uploads keep one immutable URL and remove only a failed database write', async (t) => {
  const storage = app.get(MediaService);
  const buffer = await sharp({
    create: { width: 3, height: 2, channels: 3, background: '#ff00ff' },
  })
    .png()
    .toBuffer();
  const file = { buffer, size: buffer.length, mimetype: 'image/png' };
  const root = 'https://catalogtest.public.blob.vercel-storage.com/';
  process.env.BLOB_STORE_ID = 'store_CatalogTest';
  t.after(() => {
    delete process.env.BLOB_STORE_ID;
  });
  const put = t.mock.method(blob, 'put', async (name: string) => ({ url: root + name }));
  const del = t.mock.method(blob, 'del', async () => {});
  const image = await storage.upload(file, buyerId);
  const [filename, body, options] = put.mock.calls[0].arguments;
  assert.match(filename, /^[a-f0-9-]{36}\.webp$/);
  assert.equal(image.url, root + filename);
  assert.ok(Buffer.isBuffer(body));
  assert.ok(options);
  assert.equal((await sharp(body).metadata()).format, 'webp');
  assert.equal(options.access, 'public');
  assert.equal(options.allowOverwrite, false);
  assert.equal(options.addRandomSuffix, false);
  assert.equal(options.storeId, process.env.BLOB_STORE_ID);
  assert.equal((await db.media.findUniqueOrThrow({ where: { id: image.id } })).filename, filename);
  assert.equal(del.mock.callCount(), 0);

  await assert.rejects(storage.upload(file, randomUUID(), true));
  assert.equal(del.mock.callCount(), 1);
  assert.equal(del.mock.calls[0].arguments[0], root + put.mock.calls[1].arguments[0]);
  assert.notEqual(del.mock.calls[0].arguments[0], image.url);

  const before = await db.media.count();
  put.mock.mockImplementation(async () => {
    throw new Error('provider offline');
  });
  await assert.rejects(storage.upload(file, buyerId), { status: 503 });
  assert.equal(await db.media.count(), before);
  assert.equal(del.mock.callCount(), 1);
});
test('a disconnected Vercel deployment cannot report a successful temporary upload', async (t) => {
  const previous = process.env.VERCEL;
  process.env.VERCEL = '1';
  t.after(() => {
    if (previous === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = previous;
  });
  const buffer = await sharp({ create: { width: 1, height: 1, channels: 3, background: '#000' } })
    .png()
    .toBuffer();
  const before = await db.media.count();
  await assert.rejects(
    app.get(MediaService).upload({ buffer, size: buffer.length, mimetype: 'image/png' }, buyerId),
    { status: 503 },
  );
  assert.equal(await db.media.count(), before);
});

test('the last active administrator cannot be disabled or demoted', async () => {
  const current = await request(app.getHttpServer())
    .get('/api/v1/users/me')
    .set(auth(admin))
    .expect(200);
  const previous = await db.user.findMany({
    where: { role: 'ADMIN', active: true, id: { not: current.body.id } },
    select: { id: true },
  });
  await db.user.updateMany({
    where: { id: { in: previous.map((x) => x.id) } },
    data: { active: false },
  });
  try {
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/users/${current.body.id}`)
      .set(auth(admin))
      .send({ active: false })
      .expect(409);
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/users/${current.body.id}`)
      .set(auth(admin))
      .send({ role: 'CUSTOMER' })
      .expect(409);
  } finally {
    await db.user.updateMany({
      where: { id: { in: previous.map((x) => x.id) } },
      data: { active: true },
    });
  }
});
test('logout includes the successor committed by a concurrently refreshing session', async () => {
  const email = `${randomUUID()}@example.test`;
  const user = await db.user.create({
    data: {
      email,
      username: randomUUID(),
      fullName: 'Session race',
      passwordHash: hashSync(password, 4),
    },
  });
  const signed = await request(app.getHttpServer())
    .post('/api/v1/auth/login')
    .send({ email, password })
    .expect(200);
  const claims = JSON.parse(
    Buffer.from(signed.body.accessToken.split('.')[1], 'base64url').toString(),
  ) as { sid: string };
  const original = await db.session.findUniqueOrThrow({ where: { id: claims.sid } });
  const nextToken = randomBytes(32).toString('base64url');
  const nextId = randomUUID();
  let release!: () => void;
  let ready!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const locked = new Promise<void>((resolve) => {
    ready = resolve;
  });
  const refreshTransaction = db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Session" WHERE id=${original.id}::uuid FOR UPDATE`;
      ready();
      await gate;
      await tx.session.update({ where: { id: original.id }, data: { revokedAt: new Date() } });
      await tx.session.create({
        data: {
          id: nextId,
          userId: user.id,
          familyId: original.familyId,
          tokenHash: createHash('sha256').update(nextToken).digest('hex'),
          expiresAt: new Date(Date.now() + 86400000),
        },
      });
    },
    { timeout: 15000 },
  );
  await locked;
  const logout = app.get(AuthService).logout(original.id);
  try {
    let waiting = false;
    for (let i = 0; i < 1000; i++) {
      const rows = await db.$queryRaw<
        { waiting: bigint }[]
      >`SELECT count(*) AS waiting FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%Session%'`;
      if (rows[0].waiting > 0n) {
        waiting = true;
        break;
      }
    }
    assert.equal(waiting, true, 'logout must reach the session-family lock before refresh commits');
    release();
    await refreshTransaction;
    await logout;
    assert.ok(
      (await db.session.findUniqueOrThrow({ where: { id: nextId } })).revokedAt,
      'logout must revoke the successor session',
    );
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: nextToken })
      .expect(401);
  } finally {
    release();
    await refreshTransaction.catch(() => undefined);
    await logout.catch(() => undefined);
  }
});
test('OpenAPI documents canonical responses, decimal money and public authentication routes', async () => {
  const response = await request(app.getHttpServer()).get('/docs/openapi.json').expect(200);
  const document = response.body;
  assert.equal(
    document.paths['/api/v1/products'].get.responses['200'].content['application/json'].schema.$ref,
    '#/components/schemas/ProductPage',
  );
  assert.equal(document.components.schemas.StoreProduct.properties.price.type, 'string');
  for (const schema of ['StoreCategory', 'CategoryDto', 'UpdateCategoryDto']) {
    assert.equal(document.components.schemas[schema].properties.titleFa.nullable, true);
    assert.equal(document.components.schemas[schema].properties.titleFa.type, 'string');
  }
  assert.deepEqual(document.paths['/api/v1/auth/login'].post.security, []);
  for (const [path, method, schema] of [
    ['overview', 'get', 'AdminOverview'],
    ['inventory', 'get', 'MovementPage'],
    ['users/search', 'post', 'UserPage'],
    ['reviews/search', 'post', 'ReviewPage'],
    ['orders/search', 'post', 'OrderPage'],
    ['articles', 'get', 'ArticlePage'],
  ]) {
    const operation = document.paths['/api/v1/admin/' + path][method];
    assert.equal(
      operation.responses['200'].content['application/json'].schema.$ref,
      '#/components/schemas/' + schema,
    );
    assert.ok(operation.security.length);
  }
  assert.ok(document.components.schemas.StoreCart.properties.cartItems);
  assert.equal(document.components.schemas.StoreCart.properties.cardItems, undefined);
  const visit = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    for (const [key, entry] of Object.entries(value)) {
      if (key === '$ref' && typeof entry === 'string' && entry.startsWith('#/components/schemas/'))
        assert.ok(
          document.components.schemas[entry.split('/').at(-1)!],
          `Unresolved schema ${entry}`,
        );
      else visit(entry);
    }
  };
  visit(document);
  const invalid = await request(app.getHttpServer()).get('/api/v1/products/0').expect(400);
  assert.equal(invalid.body.code, 'INVALID_ID');
  assert.equal(invalid.body.requestId, invalid.headers['x-request-id']);
  const health = await request(app.getHttpServer()).get('/api/v1/health').expect(200);
  assert.equal(health.body.database, 'connected');
});
test('Fastify multipart limits reject extra files, fields and oversized uploads before persistence', async () => {
  const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#000000' } })
    .png()
    .toBuffer();
  const before = await db.media.count();
  await request(app.getHttpServer())
    .post('/api/v1/media/avatar')
    .set(auth(buyer))
    .attach('file', png, { filename: 'one.png', contentType: 'image/png' })
    .attach('file', png, { filename: 'two.png', contentType: 'image/png' })
    .expect(413);
  await request(app.getHttpServer())
    .post('/api/v1/media/avatar')
    .set(auth(buyer))
    .field('userId', randomUUID())
    .attach('file', png, { filename: 'one.png', contentType: 'image/png' })
    .expect(413);
  const large = await request(app.getHttpServer())
    .post('/api/v1/media/avatar')
    .set(auth(buyer))
    .attach('file', Buffer.alloc(5 * 1024 * 1024 + 1), {
      filename: 'large.png',
      contentType: 'image/png',
    })
    .expect(413);
  assert.equal(large.body.requestId, large.headers['x-request-id']);
  await request(app.getHttpServer())
    .post('/api/v1/media/avatar')
    .set(auth(buyer))
    .send({})
    .expect(400);
  assert.equal(await db.media.count(), before);
});
test('Fastify serves Swagger assets and denies hidden files and traversal outside media root', async () => {
  await request(app.getHttpServer()).get('/docs').expect(200);
  await request(app.getHttpServer()).get('/docs/swagger-ui-init.js').expect(200);
  await request(app.getHttpServer()).get('/docs/swagger-ui.css').expect(200);
  const name = `${randomUUID()}.txt`;
  const sentinel = 'private-file-must-not-be-served';
  await writeFile(join(testMediaDir, '.hidden'), sentinel);
  await writeFile(join(dirname(testMediaDir), name), sentinel);
  try {
    for (const path of ['/media/.hidden', `/media/%2e%2e%2f${name}`]) {
      const response = await request(app.getHttpServer()).get(path);
      assert.ok([400, 403, 404].includes(response.status));
      assert.ok(!response.text.includes(sentinel));
    }
  } finally {
    await unlink(join(dirname(testMediaDir), name));
  }
});

test('administrator searches reject guests, customers and malformed filters', async () => {
  const api = request(app.getHttpServer());
  const get = (path: string) => api.get('/api/v1/admin/' + path);
  for (const resource of [
    'overview',
    'inventory',
    'categories',
    'articles',
    'brands',
    'features',
    'faqs',
    'orders',
    'reviews',
    'products/' + productId,
  ]) {
    await get(resource).expect(401);
    await get(resource).set(auth(buyer)).expect(403);
  }
  for (const resource of ['users', 'orders', 'reviews']) {
    const search = () => api.post('/api/v1/admin/' + resource + '/search');
    await search().send({}).expect(401);
    await search().set(auth(buyer)).send({}).expect(403);
    for (const body of [
      { search: null },
      { from: '2024-02-31' },
      { sort: 'bad' },
      { unknown: true },
    ])
      await search().set(auth(admin)).send(body).expect(400);
  }
  for (const path of [
    'overview?from=2024-02-02&to=2024-01-01',
    'overview?from=2024-02-31',
    'articles?limit=101',
    'users?role=OWNER',
    'users?active=1',
    'reviews?rating=6',
    'reviews?productId=2147483648',
    'inventory?type=OTHER',
    'inventory?variantId=0',
    'orders?minTotal=10&maxTotal=9.99',
    'orders?paymentStatus=PAID',
    'orders?minTotal=1.001',
    'products?saleEnabled=maybe',
    'products?archived=yes',
    'products?inStock=no',
  ])
    await get(path).set(auth(admin)).expect(400);
  await api.get('/api/v1/products?archived=true').expect(400);
  await api.get('/api/v1/orders?search=1').set(auth(buyer)).expect(400);
});

test('user filters, account reactivation and role changes respect session revocation', async () => {
  const api = request(app.getHttpServer());
  const email = run + '-panel@example.test';
  const registration = await api
    .post('/api/v1/auth/register')
    .send({ username: 'panel_' + run, email, password, fullName: 'Panel customer' })
    .expect(201);
  const id = registration.body.user.id;
  const path = '/api/v1/admin/users/' + id;
  const login = () => api.post('/api/v1/auth/login').send({ email, password });
  const update = () => api.patch(path).set(auth(admin));
  const search = (query: object) =>
    api.post('/api/v1/admin/users/search').set(auth(admin)).send(query).expect(200);
  const { body: self } = await api.get('/api/v1/users/me').set(auth(admin)).expect(200);
  assert.equal((await search({ search: self.id, excludeSelf: 'true' })).body.meta.total, 0);
  const result = await search({
    search: run,
    role: 'CUSTOMER',
    active: 'true',
    sort: 'name-asc',
    limit: 1,
    page: 2,
  });
  assert.equal(result.body.data.length, 1);
  assert.ok(result.body.meta.total > 1);
  await api.patch(path).set(auth(buyer)).send({ role: 'ADMIN' }).expect(403);
  await update().send({ active: null }).expect(400);
  await update().send({ role: 'OWNER' }).expect(400);
  await update().send({ active: false }).expect(200);
  await login().expect(401);
  assert.equal((await search({ search: id, active: 'true' })).body.meta.total, 0);
  for (const term of [id, email, 'panel_' + run, 'Panel customer']) {
    const matches = await search({ search: term, active: 'false', role: 'CUSTOMER' });
    assert.equal(matches.body.data[0].id, id);
    assert.equal('passwordHash' in matches.body.data[0], false);
  }
  await update().send({ active: true }).expect(200);
  await api.get('/api/v1/users/me').set(auth(registration.body.accessToken)).expect(401);
  const active = await login().expect(200);
  await update().send({ role: 'ADMIN' }).expect(200);
  await api.get('/api/v1/admin/users').set(auth(active.body.accessToken)).expect(401);
  const promoted = await login().expect(200);
  const denied = await api
    .patch(path)
    .set(auth(promoted.body.accessToken))
    .send({ active: false })
    .expect(409);
  assert.equal(denied.body.code, 'SELF_MANAGEMENT');
  await update().send({ role: 'CUSTOMER' }).expect(200);
  await api.get('/api/v1/admin/users').set(auth(promoted.body.accessToken)).expect(401);
});

test('concurrent administrators cannot demote each other after losing access', async () => {
  const api = request(app.getHttpServer());
  const create = async (label: string) => {
    const res = await api
      .post('/api/v1/auth/register')
      .send({
        email: run + label + '@example.test',
        password,
        username: run + label,
        fullName: label,
      })
      .expect(201);
    const id = res.body.user.id;
    await db.user.update({ where: { id }, data: { role: 'ADMIN' } });
    return { id, headers: auth(res.body.accessToken) };
  };
  const a = await create('first');
  const b = await create('second');
  const demote = (id: string) => api.patch('/api/v1/admin/users/' + id).send({ role: 'CUSTOMER' });
  const results = await Promise.all([demote(a.id).set(b.headers), demote(b.id).set(a.headers)]);
  const statuses = results.map((r) => r.status).sort();
  assert.equal(statuses[0], 200);
  assert.ok([401, 403].includes(statuses[1]));
  const remaining = await db.user.findMany({ where: { id: { in: [a.id, b.id] }, role: 'ADMIN' } });
  assert.equal(remaining.length, 1);
  await demote(remaining[0].id).set(auth(admin)).expect(200);
});

test('admin catalog, review, movement and content queries filter before pagination', async () => {
  const api = request(app.getHttpServer());
  const get = (path: string) => api.get('/api/v1/admin/' + path).set(auth(admin));
  const category = await db.category.create({ data: { title: run, slug: run } });
  const base = {
    categoryId: category.id,
    price: '10.00',
    discount: 10,
    isPreSale: true,
    title: run,
  };
  const product = await db.product.create({
    data: { ...base, variants: { create: { signature: '{}', stock: 1 } } },
  });
  await db.product.create({ data: { ...base, saleEnabled: false } });
  const query = {
    category: run,
    search: run,
    minPrice: '9.00',
    maxPrice: '9.00',
    preSale: 'true',
    discounted: 'true',
    sort: 'cheapest',
    limit: 1,
  };
  const selected = await get('products')
    .query({ ...query, available: 'true', saleEnabled: 'true' })
    .expect(200);
  assert.equal(selected.body.meta.total, 1);
  assert.equal(selected.body.data[0].id, product.id);
  const path = 'products/' + product.id;
  await api
    .delete('/api/v1/admin/' + path)
    .set(auth(admin))
    .expect(200);
  await api.get('/api/v1/' + path).expect(404);
  assert.ok((await get(path).expect(200)).body.archivedAt);
  const filtered = await get('products')
    .query({ ...query, archived: 'true', available: 'true' })
    .expect(200);
  assert.equal(filtered.body.meta.total, 0);
  const archived = await get('products')
    .query({ ...query, archived: 'true', available: 'false', search: product.id })
    .expect(200);
  assert.equal(archived.body.meta.total, 1);
  const restored = await api
    .post('/api/v1/admin/' + path + '/restore')
    .set(auth(admin))
    .expect(200);
  assert.equal(restored.body.archivedAt, null);
  assert.equal(restored.body.saleEnabled, false);
  const stockOnly = await get('products')
    .query({ ...query, available: 'false', inStock: 'true', saleEnabled: 'false' })
    .expect(200);
  assert.equal(stockOnly.body.meta.total, 1);
  assert.equal(stockOnly.body.data[0].id, product.id);
  const movements = await get('inventory')
    .query({ variantId, type: 'ADJUSTMENT', search: 'Test initial stock', sort: 'delta-desc' })
    .expect(200);
  assert.equal(movements.body.meta.total, 1);
  assert.equal(movements.body.data[0].productId, productId);
  assert.equal(movements.body.data[0].options.color, 'red');
  for (const rating of [2, 3, 4]) {
    await db.review.create({ data: { userId: buyerId, productId, content: run, rating } });
  }
  const reviews = await api
    .post('/api/v1/admin/reviews/search')
    .set(auth(admin))
    .send({ productId, search: run, approved: 'false', sort: 'rating-desc', limit: 1, page: 2 })
    .expect(200);
  assert.equal(reviews.body.meta.total, 3);
  assert.equal(reviews.body.data[0].rating, 3);
  const author = await api
    .post('/api/v1/admin/reviews/search')
    .set(auth(admin))
    .send({ productId, search: 'buyer-' + run, approved: 'false', rating: '4' })
    .expect(200);
  assert.equal(author.body.meta.total, 1);
  const categoryPage = await get('categories')
    .query({ search: run, sort: 'title-asc' })
    .expect(200);
  assert.ok(categoryPage.body.data.some((row: { id: number }) => row.id === category.id));
  for (const resource of ['articles', 'faqs', 'features', 'brands']) {
    for (const suffix of ['b', 'a']) {
      const field =
        resource === 'articles'
          ? { content: '<p>Hello</p>' }
          : resource === 'brands'
            ? {}
            : { description: 'Hello' };
      await api
        .post('/api/v1/admin/' + resource)
        .set(auth(admin))
        .send({ title: run + suffix, ...field })
        .expect(201);
    }
    const result = await get(resource)
      .query({ search: run, sort: 'title-asc', limit: 1, page: 2 })
      .expect(200);
    assert.equal(result.body.meta.total, 2);
    assert.equal(result.body.data[0].title, run + 'b');
  }
});

test('overview and order filters count the full UTC date range and omit cancelled value', async () => {
  const api = request(app.getHttpServer());
  const last = await db.order.findFirstOrThrow({ orderBy: { createdAt: 'desc' } });
  const date = new Date(last.createdAt.getTime() + 86400000).toISOString().slice(0, 10);
  const days = { from: date, to: date };
  const create = (quantity: number, status: 'PLACED' | 'CANCELLED', hour: string) =>
    db.order.create({
      data: {
        userId: buyerId,
        status,
        createdAt: new Date(date + 'T' + hour + 'Z'),
        total: quantity + '.00',
        items: {
          create: {
            productId,
            title: run + quantity,
            quantity,
            unitPrice: '1.00',
            netUnitPrice: '1.00',
            discount: 0,
          },
        },
      },
    });
  const first = await create(2, 'PLACED', '00:00:00.000');
  await create(3, 'PLACED', '23:59:59.999');
  await create(9, 'CANCELLED', '08:00:00.000');
  const list = await api
    .post('/api/v1/admin/orders/search')
    .set(auth(admin))
    .send({
      ...days,
      search: buyerId,
      status: 'PLACED',
      paymentStatus: 'NOT_COLLECTED',
      minTotal: '2',
      maxTotal: '3.00',
      sort: 'total-desc',
      limit: 1,
      page: 2,
    })
    .expect(200);
  assert.equal(list.body.meta.total, 2);
  assert.equal(list.body.data[0].id, first.id);
  assert.equal(list.body.data[0].items[0].title, run + '2');
  const lookup = await api
    .get('/api/v1/admin/orders')
    .set(auth(admin))
    .query({ search: first.id })
    .expect(200);
  assert.equal(lookup.body.meta.total, 1);
  const { body } = await api.get('/api/v1/admin/overview').set(auth(admin)).query(days).expect(200);
  assert.deepEqual(body.orders, {
    PLACED: 2,
    CANCELLED: 1,
    DELIVERED: 0,
    PROCESSING: 0,
    SHIPPED: 0,
  });
  assert.equal(body.currency, 'USD');
  assert.equal(body.orderValue, '5.00');
  assert.equal(body.topProducts.length, 1);
  assert.equal(body.topProducts[0].productId, productId);
  assert.equal(body.topProducts[0].quantity, 5);
  assert.equal(body.pendingReviews, await db.review.count({ where: { approved: false } }));
  assert.equal(body.products, await db.product.count({ where: { archivedAt: null } }));
  const empty = await api
    .get('/api/v1/admin/products')
    .set(auth(admin))
    .query({ inStock: 'false', archived: 'false', limit: 1 })
    .expect(200);
  assert.equal(body.outOfStock, empty.body.meta.total);
});

test('Fastify auth rate limiting returns the canonical error without blocking other API routes', async () => {
  let response;
  for (let i = 0; i < 41; i++) {
    response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('Origin', 'http://localhost:5173')
      .send({});
    if (response.status === 429) break;
    assert.equal(response.status, 400);
  }
  assert.equal(response!.status, 429);
  assert.equal(response!.body.code, 'RATE_LIMITED');
  assert.equal(response!.body.requestId, response!.headers['x-request-id']);
  assert.equal(response!.headers['access-control-allow-origin'], 'http://localhost:5173');
  assert.ok(Number(response!.headers['retry-after']) > 0);
  await request(app.getHttpServer())
    .options('/api/v1/auth/login')
    .set('Origin', 'http://localhost:5173')
    .set('Access-Control-Request-Method', 'POST')
    .expect(204);
  await request(app.getHttpServer()).get('/api/v1/health').expect(200);
});

test('guest cart rejects client prices and merges once with stock limits', async () => {
  const api = request(app.getHttpServer());
  await api.delete('/api/v1/cart').set(auth(buyer)).expect(200);
  const { categoryId } = await db.product.findUniqueOrThrow({ where: { id: productId } });
  const product = await db.product.create({
    data: {
      title: 'Guest item',
      categoryId,
      price: '5.00',
      discount: 10,
      variants: { create: { signature: '{}', stock: 4 } },
    },
    include: { variants: true },
  });
  const item = { variantId: product.variants[0].id, quantity: 1 };
  const items = [item];
  const mergeId = randomUUID();
  const merge = (id: string) =>
    api.post('/api/v1/cart/merge').set(auth(buyer)).send({ items, mergeId: id }).expect(201);
  for (const invalid of [
    [{ ...item, price: 0 }],
    [null],
    [item, item],
    [],
    [{ ...item, quantity: 10001 }],
  ]) {
    await api.post('/api/v1/cart/preview').send({ items: invalid }).expect(400);
    await api
      .post('/api/v1/cart/merge')
      .set(auth(buyer))
      .send({ items: invalid, mergeId })
      .expect(400);
  }
  await api.post('/api/v1/cart/merge').send({ items, mergeId }).expect(401);
  const preview = await api.post('/api/v1/cart/preview').send({ items }).expect(201);
  assert.equal(preview.body.total, '4.50');
  await api
    .post('/api/v1/cart/items')
    .set(auth(buyer))
    .send({ ...item, quantity: 2 })
    .expect(201);
  await Promise.all([merge(mergeId), merge(mergeId)]);
  const replay = await merge(mergeId);
  assert.equal(replay.body.total, '13.50');
  assert.equal(replay.body.merged, true);
  const limited = await api
    .post('/api/v1/cart/merge')
    .set(auth(buyer))
    .send({ items: [{ ...item, quantity: 2 }], mergeId: randomUUID() })
    .expect(201);
  assert.equal(limited.body.cartItems[0].quantity, 4);
  assert.equal(limited.body.adjusted, true);
  await api.delete('/api/v1/cart').set(auth(buyer)).expect(200);
  assert.deepEqual((await merge(mergeId)).body.cartItems, []);
});
