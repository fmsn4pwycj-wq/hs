#!/usr/bin/env node
// H♥S — secure administrative setup of the TWO authorized accounts.
// Run on your own computer only:  npm run create-users
// Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in your shell or in .env (never VITE_-prefixed).
// Passwords are typed interactively (hidden) and never written to disk.
import { createClient } from '@supabase/supabase-js';
import { readFileSync, existsSync } from 'node:fs';
import readline from 'node:readline';

function loadEnv() {
  if (!existsSync('.env')) return;
  for (const line of readFileSync('.env', 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}
loadEnv();

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const domain = process.env.VITE_AUTH_EMAIL_DOMAIN || 'hs.app.invalid';
if (!url || !key) {
  console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.');
  process.exit(1);
}

function ask(q, hidden = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = (s) => { if (s.includes(q)) rl.output.write(s); else rl.output.write('*'); };
    }
    rl.question(q, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(a.trim()); });
  });
}

const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

const { count } = await db.from('authorized_users').select('*', { count: 'exact', head: true });
if ((count ?? 0) >= 2) {
  console.log('Two authorized accounts already exist. Nothing to do.');
  process.exit(0);
}

const users = [];
for (let i = (count ?? 0) + 1; i <= 2; i++) {
  console.log(`\n— Account ${i} of 2 —`);
  const username = (await ask('Username (3-32 chars: a-z 0-9 _ .): ')).toLowerCase();
  if (!/^[a-z0-9_.]{3,32}$/.test(username)) { console.error('Invalid username.'); process.exit(1); }
  const displayName = await ask('Display name: ');
  const pw = await ask('Password (min 12 chars): ', true);
  const pw2 = await ask('Repeat password: ', true);
  if (pw.length < 12) { console.error('Password too short.'); process.exit(1); }
  if (pw !== pw2) { console.error('Passwords do not match.'); process.exit(1); }

  const { data, error } = await db.auth.admin.createUser({
    email: `${username}@${domain}`,
    password: pw,
    email_confirm: true,
    user_metadata: { username },
  });
  if (error) { console.error('Create failed:', error.message); process.exit(1); }
  const id = data.user.id;
  let r = await db.from('authorized_users').insert({ user_id: id, username });
  if (r.error) { console.error(r.error.message); await db.auth.admin.deleteUser(id); process.exit(1); }
  await db.from('profiles').insert({ user_id: id, display_name: displayName || username });
  await db.from('user_presence').insert({ user_id: id });
  await db.from('user_preferences').insert({ user_id: id, prefs: {} });
  users.push(id);
  console.log(`Created ${username}.`);
}

// Create the single conversation once both accounts exist.
const { data: all } = await db.from('authorized_users').select('user_id');
if (all?.length === 2) {
  let { data: conv } = await db.from('conversations').select('id').maybeSingle();
  if (!conv) {
    const ins = await db.from('conversations').insert({}).select('id').single();
    if (ins.error) { console.error(ins.error.message); process.exit(1); }
    conv = ins.data;
  }
  for (const u of all) {
    await db.from('conversation_members').upsert({ conversation_id: conv.id, user_id: u.user_id });
    await db.from('message_receipts').upsert({ conversation_id: conv.id, user_id: u.user_id });
  }
  console.log('\nConversation ready. Both accounts can now sign in. H♥S — Just You & Me');
}
