// Run against the disposable PostgreSQL fixture described in ticket 14.
require('reflect-metadata');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Controller, Module } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { UsersService } = require('@gitroom/nestjs-libraries/database/prisma/users/users.service');
const { UsersRepository } = require('@gitroom/nestjs-libraries/database/prisma/users/users.repository');
const { PrismaService, PrismaRepository, PrismaTransaction } = require('@gitroom/nestjs-libraries/database/prisma/prisma.service');
const { PublicController } = require('@gitroom/backend/api/routes/public.controller');

async function run() {
  const target = new URL(process.env.DATABASE_URL);
  assert.equal(target.host, '127.0.0.1:55414');
  assert.equal(target.pathname, '/digest14');
  const db = new PrismaService();
  const repo = new UsersRepository(new PrismaRepository(db), new PrismaTransaction(db));
  const users = new UsersService(repo);
  class ReviewController extends PublicController {
    constructor() { super(undefined, undefined, undefined, undefined, undefined, users); }
  }
  Controller('/public')(ReviewController);
  class FixtureModule {}
  Module({ controllers: [ReviewController] })(FixtureModule);
  let app;
  try {
    app = await NestFactory.create(FixtureModule, { logger: false });
    await app.listen(0, '127.0.0.1');
    const origin = await app.getUrl();
    process.env.FRONTEND_URL = origin;
    async function seed(label, daysOld) {
      return db.user.create({ data: {
        email: label + '-' + randomUUID() + '@example.test', providerName: 'LOCAL', timezone: 0,
        createdAt: new Date(Date.now() - daysOld * 86_400_000),
      } });
    }
    const eligible = await seed('eligible', 60);
    const recent = await seed('recent', 1);
    const optedOut = await seed('opt-out', 90);
    async function open(html, action, userId) {
      const href = Array.from(html.matchAll(/href="([^"]+)"/g), ([, value]) => new URL(value))
        .find((url) => url.pathname === '/review-ask/' + action);
      assert.equal(href.origin, origin);
      assert.equal(href.searchParams.get('user'), userId);
      const response = await fetch(origin + '/public' + href.pathname, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.fromEntries(href.searchParams)),
      });
      assert.equal(response.status, 201);
      return response.json();
    }
    process.env.STRIPE_PUBLISHABLE_KEY = '';
    assert.equal(await users.claimReviewAskEmail(eligible.id), '');
    assert.deepEqual(await users.getReviewAsk(eligible.id), { show: false });
    assert.equal((await repo.getReviewAsk(eligible.id)).reviewAskCount, 0);
    process.env.STRIPE_PUBLISHABLE_KEY = 'pk_test_fixture';
    assert.equal(await users.claimReviewAskEmail(recent.id), '');
    assert.equal((await repo.getReviewAsk(recent.id)).reviewAskedAt, null);
    const claims = await Promise.all([users.claimReviewAskEmail(eligible.id), users.claimReviewAskEmail(eligible.id)]);
    assert.equal(claims.filter(Boolean).length, 1);
    const confirmed = await open(claims.find(Boolean), 'review', eligible.id);
    assert.deepEqual(confirmed, { url: 'https://www.trustpilot.com/evaluate/postiz.com' });
    assert.deepEqual(await users.getReviewAsk(eligible.id), { show: false });
    const reviewed = await repo.getReviewAsk(eligible.id);
    assert.equal(reviewed.reviewAskCount, 1);
    assert.ok(reviewed.reviewAskedAt instanceof Date && reviewed.reviewClickedAt instanceof Date);
    await users.setReviewAsk(optedOut.id, { action: 'close' });
    const stopped = await open(await users.claimReviewAskEmail(optedOut.id), 'stop', optedOut.id);
    assert.deepEqual(stopped, { done: true });
    const opted = await repo.getReviewAsk(optedOut.id);
    assert.ok(opted.reviewBannerClosedAt instanceof Date && opted.reviewOptOutAt instanceof Date);
    console.log(JSON.stringify({ database: target.host + target.pathname, http: origin,
      eligible: reviewed, recent: await repo.getReviewAsk(recent.id), optedOut: opted,
      signedReviewResponse: confirmed, signedStopResponse: stopped, competingClaimsAccepted: claims.filter(Boolean).length }));
  } finally {
    if (app) await app.close();
    await db.$disconnect();
  }
}
run().catch((error) => { console.error(error); process.exitCode = 1; });
