// Owner-only tool for moving accounts to Supabase Auth. Never import this from src/.
//   node scripts/accounts.ts            check only, changes nothing
//   node scripts/accounts.ts copy       create the missing sign-in accounts
//   node scripts/accounts.ts set-email  give one unused account its owner's real email
// It asks for the project URL and secret key. The key is hidden while typed and never saved.
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { createClient } from '@supabase/supabase-js';

interface Account {
  id: string;
  email?: string | null;
}

interface AdminError {
  error: { message: string } | null;
}

const OLD_ADMIN_ID = 'a0000000-0000-0000-0000-000000000001';
const OLD_ADMIN_EMAIL = 'admin@gmail.com';
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const normalize = (email?: string | null) => (email ?? '').trim().toLowerCase();
const placeholder = (id: string) => `${id}@no-email.invalid`;

// The old app invented @bohol.ph addresses, so none of them can be trusted to reach their driver.
const isUsable = (email: string) =>
  /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) && !/@(bohol\.ph|no-email\.invalid)$/.test(email) && email !== OLD_ADMIN_EMAIL;

export function planCopy(profiles: Account[], accounts: Account[]) {
  const plan = {
    create: [] as { id: string; email: string }[],
    needsEmail: [] as string[],
    problems: [] as string[],
    alreadyCopied: 0,
    retired: 0,
  };
  const emailById = new Map(accounts.map(a => [a.id, normalize(a.email)]));
  const idByEmail = new Map(accounts.map(a => [normalize(a.email), a.id]));
  const seen = new Map<string, string>();

  for (const profile of profiles) {
    const email = normalize(profile.email);
    if (profile.id === OLD_ADMIN_ID || email === OLD_ADMIN_EMAIL) {
      plan.retired += 1;
      continue;
    }

    const wanted = isUsable(email) ? email : placeholder(profile.id);
    const current = emailById.get(profile.id);
    const twin = seen.get(wanted);
    const owner = idByEmail.get(wanted);
    seen.set(wanted, profile.id);

    if (current === placeholder(profile.id) || (current === undefined && wanted === placeholder(profile.id))) {
      plan.needsEmail.push(profile.id);
    }

    if (twin) {
      plan.problems.push(`Accounts ${twin} and ${profile.id} have the same email.`);
    } else if (current !== undefined) {
      if (current === wanted || current === placeholder(profile.id)) plan.alreadyCopied += 1;
      else plan.problems.push(`The email on account ${profile.id} changed after it was copied.`);
    } else if (owner) {
      plan.problems.push(`The email on account ${profile.id} is used by another sign-in account, ${owner}.`);
    } else if (!UUID_V4.test(profile.id)) {
      plan.problems.push(`Account ${profile.id} has an ID that Supabase Auth cannot keep.`);
    } else {
      plan.create.push({ id: profile.id, email: wanted });
    }
  }
  return plan;
}

// With confirmation off, a stranger could sign up with a copied driver's email and take the account.
export function checkEmailConfirmation(settings: unknown) {
  if ((settings as { mailer_autoconfirm?: unknown } | null)?.mailer_autoconfirm !== false) {
    throw new Error('Stopped: turn on "Confirm email" in Supabase Auth first, and never turn it off. Nothing was changed.');
  }
}

export async function copyAccounts(
  admin: { createUser(user: { id: string; email: string; email_confirm: false }): Promise<AdminError> },
  plan: ReturnType<typeof planCopy>
) {
  if (plan.problems.length > 0) throw new Error('Nothing was copied. Fix the problems first.');
  let copied = 0;
  for (const user of plan.create) {
    // No password and not confirmed: only someone who can open the emailed reset link gets in.
    const { error } = await admin.createUser({ ...user, email_confirm: false });
    if (error) throw new Error(`Stopped at account ${user.id}: ${error.message} (${copied} copied). It is safe to run this again.`);
    copied += 1;
  }
  return copied;
}

export async function setAccountEmail(
  admin: {
    getUserById(id: string): Promise<AdminError & {
      data: { user: { email_confirmed_at?: string; last_sign_in_at?: string } | null };
    }>;
    updateUserById(id: string, change: { email: string }): Promise<AdminError>;
  },
  id: string,
  newEmail: string
) {
  const email = normalize(newEmail);
  if (!isUsable(email)) throw new Error('Enter the driver\'s real email.');

  const { data, error } = await admin.getUserById(id);
  if (error || !data.user) throw new Error('No sign-in account has that ID.');
  if (data.user.email_confirmed_at || data.user.last_sign_in_at) {
    throw new Error('Stopped: this account is already confirmed or in use. Changing it could give it to the wrong person.');
  }

  const result = await admin.updateUserById(id, { email });
  if (result.error) throw new Error(result.error.message);
}

async function ask(question: string, hidden = false) {
  process.stdout.write(question);
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const prompt = createInterface({ input: process.stdin, output: hidden ? silent : process.stdout, terminal: true });
  const answer = await prompt.question('');
  prompt.close();
  if (hidden) process.stdout.write('\n');
  return answer.trim();
}

async function main() {
  const command = process.argv[2] ?? 'check';
  if (!['check', 'copy', 'set-email'].includes(command)) throw new Error('Use: check, copy or set-email.');
  if (!process.stdin.isTTY) throw new Error('Run this yourself in a terminal window.');

  const url = (await ask('Supabase project URL: ')).replace(/\/+$/, '');
  const project = /^https:\/\/([a-z0-9]+)\.supabase\.co$/.exec(url)?.[1];
  if (!project) throw new Error('That is not a Supabase project URL.');
  const key = await ask('Secret key (hidden): ', true);
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const settings = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: key } });
  if (!settings.ok) throw new Error('Could not read the Supabase Auth settings. Check the URL and key.');
  checkEmailConfirmation(await settings.json());
  const confirmProject = async () => {
    if ((await ask(`This CHANGES project ${project}. Type ${project} to continue: `)) !== project) {
      throw new Error('Cancelled. Nothing was changed.');
    }
  };

  if (command === 'set-email') {
    console.log('Only continue if you have checked who this driver is outside the app.');
    const id = await ask('Account ID: ');
    const email = await ask('Their real email: ');
    if (normalize(await ask('Type the email again: ')) !== normalize(email)) throw new Error('The emails do not match.');
    await confirmProject();
    await setAccountEmail(client.auth.admin, id, email);
    console.log('Done. Ask the driver to open the app and choose "Forgot password?".');
    return;
  }

  const pageSize = 500;
  const profiles: Account[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await client.from('users').select('id,email').order('id').range(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    profiles.push(...data);
    if (data.length < pageSize) break;
  }
  const accounts: Account[] = [];
  for (let page = 1; ; page += 1) {
    const { data, error } = await client.auth.admin.listUsers({ page, perPage: pageSize });
    if (error) throw new Error(error.message);
    accounts.push(...data.users);
    if (data.users.length < pageSize) break;
  }

  const plan = planCopy(profiles, accounts);
  console.log(`\nProfiles: ${profiles.length}`);
  console.log(`Already copied: ${plan.alreadyCopied}`);
  console.log(`To copy: ${plan.create.length}`);
  console.log(`Old default admin, not copied: ${plan.retired}`);
  console.log(`Need a real email before they can sign in: ${plan.needsEmail.length}`);
  for (const id of plan.needsEmail) console.log(`  ${id}`);
  console.log(`Problems: ${plan.problems.length}`);
  for (const problem of plan.problems) console.log(`  ${problem}`);

  if (command === 'check') {
    console.log('\nThis was only a check. Nothing was changed.');
    return;
  }
  if (plan.problems.length === 0) await confirmProject();
  console.log(`Copied: ${await copyAccounts(client.auth.admin, plan)}`);
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
