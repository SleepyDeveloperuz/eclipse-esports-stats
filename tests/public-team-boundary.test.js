import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore, MLBB_KEYS } from '../lib/mlbb/store.js';
import { createTeamRepository } from '../lib/team-store.js';

process.env.ADMIN_PASSWORD = 'fixture-private-admin';
process.env.VIEWER_PASSWORD = 'fixture-private-viewer';
process.env.SESSION_SECRET = 'fixture-private-session-secret-with-over-thirty-two-characters';
process.env.GIST_ID = 'fixture-private-team';
const [{ default: sync }, { default: briefing }, { default: submissions }, { default: ocr }, { default: auth }] = await Promise.all([
  import('../api/sync.js'), import('../api/briefing.js'), import('../api/submissions.js'), import('../api/ocr.js'), import('../api/auth.js')
]);
const response = () => ({ headers: {}, statusCode: 200,
  setHeader(name, value) { this.headers[name] = value; },
  status(value) { this.statusCode = value; return this; },
  json(value) { this.body = value; return this; }
});

test('teammate can read team pages and submit their own draft while only the captain can correct and approve it', async t => {
  const env = { TELEGRAM_BOT_TOKEN: '', KV_REST_API_URL: 'https://redis-fixture.upstash.io', KV_REST_API_TOKEN: 'fixture-redis',
    UPSTASH_REDIS_REST_URL: 'https://redis-fixture.upstash.io', UPSTASH_REDIS_REST_TOKEN: 'fixture-redis' };
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    assert.equal(url, 'https://redis-fixture.upstash.io');
    const [command, key] = JSON.parse(body);
    if (command === 'EVAL') return Response.json({ result: [1, 60000] });
    assert.equal(command, 'GET');
    return Response.json({ result: key === MLBB_KEYS.catalog ? JSON.stringify({ data: [{ id: 1, name: 'Miya' }] }) : null });
  });
  const core = { revision: 1, players: [{ id: 'p1', name: 'Fixture Teammate' }, { id: 'p2', name: 'Shadow as always' }], matches: [] };
  const repository = createTeamRepository({ store: createMemoryStore(), key: 'auth-fixture',
    seed: async () => ({ 'eclipse_data.json': { content: JSON.stringify(core) } }) });
  const call = async (handler, { method = 'GET', token, query = {}, body = {} } = {}) => {
    const res = response();
    await repository.transaction(() => handler({ method, query, body, headers: token ? { authorization: `Bearer ${token}` } : {}, socket: {} }, res));
    return res;
  };
  const login = async (role, device) => {
    const res = await call(auth, { method: 'POST', body: { role, voterId: device,
      password: role === 'admin' ? process.env.ADMIN_PASSWORD : process.env.VIEWER_PASSWORD } });
    assert.equal(res.statusCode, 200);
    return res.body.token;
  };
  const token = await login('viewer', 'fixture_device_one');
  const other = await login('viewer', 'fixture_device_two');
  const captain = await login('admin', 'fixture_device_admin');
  assert.equal((await call(sync, { token, query: { collection: 'roster' } })).body.players[0].name, 'Fixture Teammate');
  assert.deepEqual((await call(sync, { token })).body.matches, []);
  assert.equal((await call(briefing, { token })).statusCode, 200);

  const draft = { date: '2026-11-19', result: 'win', matchType: 'ranked', claimedPlayerId: 'p1',
    playerStats: [{ playerId: 'p1', heroUsed: 'Miya', kills: 9, deaths: 1, assists: 5 }] };
  const created = await call(submissions, { method: 'POST', token, body: { claimedPlayerId: 'p1', draft } });
  assert.equal(created.statusCode, 201, JSON.stringify(created.body));
  const { id, updatedAt, status, submitter } = created.body.submission;
  assert.equal(status, 'pending');
  assert.equal((await call(submissions, { token, query: { id } })).body.submission.id, id);
  assert.equal((await call(submissions, { token: other, query: { id } })).statusCode, 404);
  for (const action of ['approve', 'edit_match']) {
    assert.equal((await call(submissions, { method: 'PATCH', token, body: { id, action } })).statusCode, 401);
  }
  assert.equal((await call(submissions, { method: 'DELETE', token, query: { id } })).statusCode, 401);
  assert.equal((await call(sync, { method: 'POST', token, body: core })).statusCode, 401);

  const corrected = await call(submissions, { method: 'PATCH', token: captain,
    body: { id, action: 'correct_approve', expectedUpdatedAt: updatedAt, draft: { ...draft, notes: 'Reviewed' } } });
  assert.equal(corrected.statusCode, 200, JSON.stringify(corrected.body));
  assert.deepEqual(corrected.body.submission.submitter, submitter);
  assert.equal(corrected.body.match.notes, 'Reviewed');

  const firstBattle = '958494160887065787', otherBattle = '958494160887065788';
  const firstDraft = { ...draft, sourceBattleId: firstBattle, durationFormatted: '14:12', playerStats: [{ ...draft.playerStats[0], kills: 11 }] };
  const firstSubmission = await call(submissions, { method: 'POST', token, body: { claimedPlayerId: 'p1', draft: firstDraft } });
  const nextDraft = { ...firstDraft, playerStats: [{ ...firstDraft.playerStats[0], kills: 12, goldEarned: 13206 }, { playerId: 'p2', heroUsed: 'Miya', kills: 9, deaths: 4, assists: 14 }] };
  const nextSubmission = await call(submissions, { method: 'POST', token, body: { claimedPlayerId: 'p1', draft: nextDraft } });
  assert.equal(firstSubmission.statusCode, 201, JSON.stringify(firstSubmission.body));
  assert.equal(nextSubmission.statusCode, 201, JSON.stringify(nextSubmission.body));
  const approve = id => call(submissions, { method: 'PATCH', token: captain, body: { id, action: 'approve', allowProbableDuplicate: true } });
  const concurrently = await Promise.all([approve(firstSubmission.body.submission.id), approve(nextSubmission.body.submission.id)]);
  assert.deepEqual(concurrently.map(item => item.statusCode).sort(), [200, 409]);
  assert.equal(concurrently.find(item => item.statusCode === 409).body.code, 'BATTLE_ALREADY_SAVED');
  const saved = concurrently.find(item => item.statusCode === 200).body.match;
  const pendingId = saved.sourceSubmissionId === firstSubmission.body.submission.id ? nextSubmission.body.submission.id : firstSubmission.body.submission.id;
  const pending = (await call(submissions, { token: captain, query: { id: pendingId } })).body.submission;
  assert.deepEqual(pending.quality.battleReviews[0].conflicts.map(row => row.field), ['kills']);
  const merge = { action: 'link_existing', id: pendingId, matchId: saved.id, expectedUpdatedAt: pending.updatedAt,
    expectedMatchUpdatedAt: saved.updatedAt, merge: true };
  const blocked = await call(submissions, { method: 'PATCH', token: captain, body: merge });
  assert.equal(blocked.body.code, 'BATTLE_MERGE_CONFIRMATION');
  const merged = await call(submissions, { method: 'PATCH', token: captain, body: { ...merge, confirmDifferences: true } });
  assert.equal(merged.statusCode, 200, JSON.stringify(merged.body));
  assert.deepEqual([merged.body.match.id, merged.body.match.playerStats[0].kills, merged.body.match.playerStats[0].goldEarned],
    [saved.id, saved.playerStats[0].kills, 13206]);
  assert.equal(merged.body.match.playerStats.find(row => row.playerId === 'p2').kills, 9);

  const save = { action: 'save', idempotencyKey: 'key_fixture_replay', draft: { ...firstDraft, sourceBattleId: otherBattle } };
  const replies = [];
  for (let index = 0; index < 2; index++) replies.push(await call(submissions, { method: 'POST', token: captain, body: save }));
  assert.deepEqual(replies.map(item => item.statusCode), [201, 201]);
  assert.ok(replies[0].body.match?.id);
  assert.equal(replies[1].body.match.id, replies[0].body.match.id);
  const withChanges = await call(submissions, { method: 'POST', token: captain, body: { ...save, draft: nextDraft } });
  assert.equal(withChanges.body.code, 'SAVE_KEY_CONFLICT');
  const official = (await call(sync, { token })).body.matches;
  for (const battle of [firstBattle, otherBattle]) assert.equal(official.filter(match => match.sourceBattleId === battle).length, 1);
});
test('public Meta Lab does not grant anonymous team statistics, Briefing, submissions, history, Weekly or OCR access', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => { assert.fail('Anonymous callers must not reach private storage or AI'); };
  try {
    for (const [handler, method, query] of [[sync, 'GET', {}], [briefing, 'GET', {}], [submissions, 'GET', {}], [submissions, 'GET', { feature: 'history' }], [submissions, 'GET', { feature: 'weekly' }], [ocr, 'POST', {}]]) {
      const res = response();
      await handler({ method, headers: {}, query, body: {}, socket: {} }, res);
      assert.equal(res.statusCode, 401);
      assert.equal(res.body.players, undefined); assert.equal(res.body.matches, undefined);
    }
  } finally { globalThis.fetch = original; }
});
