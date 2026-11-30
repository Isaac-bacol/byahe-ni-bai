// Run: npm test. Made-up accounts only; never connects to a real project.
import assert from 'node:assert/strict';
import test from 'node:test';
import { checkEmailConfirmation, copyAccounts, planCopy, setAccountEmail } from './accounts.ts';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';

test('copies real emails in lower case and gives made-up or broken ones a placeholder', () => {
  const plan = planCopy(
    [{ id: A, email: 'A@Example.test' }, { id: B, email: 'juan@bohol.ph' }, { id: C, email: 'not an email' }],
    []
  );
  assert.deepEqual(plan.problems, []);
  assert.deepEqual(plan.create, [
    { id: A, email: 'a@example.test' },
    { id: B, email: `${B}@no-email.invalid` },
    { id: C, email: `${C}@no-email.invalid` },
  ]);
  assert.deepEqual(plan.needsEmail, [B, C]);
});

// ROLLOUT.md step 5.3 uses this for a driver whose real email is not confirmed yet.
test('an account set to its own placeholder is copied with it, and still needs a real email', () => {
  const account = { id: A, email: `${A}@no-email.invalid` };
  const first = planCopy([account], []);
  assert.deepEqual([first.create, first.needsEmail, first.problems], [[account], [A], []]);
  const again = planCopy([account], [account]);
  assert.deepEqual([again.create, again.needsEmail, again.problems, again.alreadyCopied], [[], [A], [], 1]);
});

test('never copies the old default admin', () => {
  const plan = planCopy(
    [{ id: 'a0000000-0000-0000-0000-000000000001', email: 'x@example.test' }, { id: A, email: 'Admin@Gmail.com' }],
    []
  );
  assert.deepEqual([plan.create, plan.problems, plan.retired], [[], [], 2]);
});

test('can be run again without copying anyone twice', () => {
  const plan = planCopy(
    [{ id: A, email: 'a@example.test' }, { id: B, email: 'juan@bohol.ph' }],
    [{ id: A, email: 'a@example.test' }, { id: B, email: `${B}@no-email.invalid` }]
  );
  assert.deepEqual([plan.create, plan.problems, plan.alreadyCopied], [[], [], 2]);
  assert.deepEqual(plan.needsEmail, [B]);
});

test('reports duplicate, changed and taken emails, and IDs that cannot be kept', () => {
  assert.match(planCopy([{ id: A, email: 'x@example.test' }, { id: B, email: 'X@example.test' }], []).problems[0], /same email/);
  assert.match(planCopy([{ id: A, email: 'new@example.test' }], [{ id: A, email: 'old@example.test' }]).problems[0], /changed/);
  assert.match(planCopy([{ id: A, email: 'a@example.test' }], [{ id: B, email: 'a@example.test' }]).problems[0], /another sign-in/);
  assert.match(planCopy([{ id: 'b0000000-0000-0000-0000-000000000002', email: 'a@example.test' }], []).problems[0], /ID/);
});

test('problem messages never contain an email', () => {
  const plan = planCopy([{ id: A, email: 'x@example.test' }, { id: B, email: 'x@example.test' }], [{ id: C, email: 'x@example.test' }]);
  assert.ok(plan.problems.length > 0);
  assert.doesNotMatch(plan.problems.join(), /@/);
});

test('copying creates accounts with the same ID, no password and an unconfirmed email', async () => {
  const sent: object[] = [];
  const admin = { createUser: async (user: object) => { sent.push(user); return { error: null }; } };
  await copyAccounts(admin, planCopy([{ id: A, email: 'a@example.test' }], []));
  assert.deepEqual(sent, [{ id: A, email: 'a@example.test', email_confirm: false }]);
});

test('copying does nothing if there is any problem, and stops at the first failure', async () => {
  let calls = 0;
  const failing = { createUser: async () => { calls += 1; return { error: { message: 'failed' } }; } };
  const bad = planCopy([{ id: A, email: 'x@example.test' }, { id: B, email: 'x@example.test' }], []);
  await assert.rejects(copyAccounts(failing, bad), /Nothing was copied/);
  assert.equal(calls, 0);

  const good = planCopy([{ id: A, email: 'a@example.test' }, { id: B, email: 'b@example.test' }], []);
  await assert.rejects(copyAccounts(failing, good), /0 copied/);
  assert.equal(calls, 1);
});

test('refuses to continue unless Supabase clearly says email confirmation is on', () => {
  assert.doesNotThrow(() => checkEmailConfirmation({ mailer_autoconfirm: false }));
  for (const settings of [{ mailer_autoconfirm: true }, {}, null]) {
    assert.throws(() => checkEmailConfirmation(settings), /Confirm email/);
  }
});

function fakeAdmin(user: object | null) {
  const updates: unknown[] = [];
  return {
    updates,
    getUserById: async () => ({ data: { user }, error: user ? null : { message: 'not found' } }),
    updateUserById: async (id: string, change: object) => { updates.push([id, change]); return { error: null }; },
  };
}

test('sets a real email on the same account without confirming it', async () => {
  const admin = fakeAdmin({ id: A });
  await setAccountEmail(admin, A, ' Real@Example.test ');
  assert.deepEqual(admin.updates, [[A, { email: 'real@example.test' }]]);
});

test('refuses to change an account that is missing, confirmed or already used', async () => {
  for (const user of [null, { id: A, email_confirmed_at: '2026-11-30T00:00:00Z' }, { id: A, last_sign_in_at: '2026-11-30T00:00:00Z' }]) {
    const admin = fakeAdmin(user);
    await assert.rejects(setAccountEmail(admin, A, 'real@example.test'));
    assert.deepEqual(admin.updates, []);
  }
});

test('refuses broken or made-up replacement emails', async () => {
  for (const email of ['nope', 'x@bohol.ph', `${A}@no-email.invalid`, 'admin@gmail.com']) {
    const admin = fakeAdmin({ id: A });
    await assert.rejects(setAccountEmail(admin, A, email), /real email/);
    assert.deepEqual(admin.updates, []);
  }
});
