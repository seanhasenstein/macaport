#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-var-requires */
/*
 * Replaces every real person's details in a TEST database, so nothing a
 * test does can reach a stranger and no real customer's data sits in it.
 * The storefront and the admin dashboard share the database, so this one
 * script covers both.
 *
 *   node scripts/scrub-test-emails.js --host <part of the cluster hostname>
 *   node scripts/scrub-test-emails.js --host <part of the cluster hostname> --apply
 *
 * Dry run by default; --apply writes. Run it again whenever production
 * data is copied into a test database. A second run changes nothing.
 *
 * --host is required and must match the host in DATABASE_URL. It exists so
 * that this cannot be run against a database you did not name on purpose:
 * pointed at production it would destroy every customer's details. The
 * production cluster is refused outright, whatever --host says.
 *
 * Emails. Every string that is an email address, in any field of any
 * collection, is rewritten to <keep>+t<hash>@<domain>. There is no list of
 * fields to fall out of date: a field added next year is covered. The hash
 * comes from the original address, so the same person stays the same alias
 * everywhere (a member's email on the benefit still matches their orders).
 * Addresses that already belong to you (--keep, default
 * seanhasenstein@gmail.com, including its plus-aliases) are left alone.
 *
 * Names, phone numbers and street addresses. firstName, lastName, phone,
 * and shippingAddress.street/street2 are replaced with made-up values,
 * wherever they appear. City, state and zip stay, so tax and shipping
 * still behave. A record whose own email is one of yours (a test order
 * you placed, a member you added by hand) keeps its details.
 *
 * Not touched: free text (order notes, contact messages), store names and
 * store addresses, and anything outside the database named in
 * DATABASE_URL. memberBenefitCodes is emptied outright.
 */
// This driver parses the connection string in a way newer Node versions
// deprecate, and Node's warning prints the whole string, password included.
// Silenced so running this never puts a database password on screen.
process.noDeprecation = true;

const crypto = require('crypto');
const { loadEnvConfig } = require(require.resolve('@next/env', {
  paths: [require.resolve('next/package.json')],
}));
const { MongoClient } = require('mongodb');

loadEnvConfig(process.cwd());

// Hostname fragments this will never write to: the production cluster.
const NEVER = ['yiwtnsw'];

const argv = process.argv.slice(2);
const opt = name => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? undefined : argv[i + 1];
};
const APPLY = argv.includes('--apply');
const HOST = opt('host');
const KEEP = (opt('keep') || 'seanhasenstein@gmail.com').toLowerCase();
const [keepLocal, keepDomain] = KEEP.split('@');

const refuse = message => {
  console.error(message);
  process.exit(1);
};

if (!HOST) refuse('--host <part of the cluster hostname> is required');
if (!keepLocal || !keepDomain) refuse(`--keep is not an email: ${KEEP}`);

const url = process.env.DATABASE_URL || '';
const hostPart = url
  .replace(/^mongodb(\+srv)?:\/\//, '')
  .replace(/^[^@/]*@/, '')
  .split(/[/?]/)[0];
if (!hostPart.includes(HOST)) {
  refuse(
    `DATABASE_URL host "${hostPart}" does not contain "${HOST}"; refusing`
  );
}
if (NEVER.some(part => hostPart.includes(part))) {
  refuse(`"${hostPart}" is the production cluster; refusing`);
}
if (process.env.VERCEL_ENV === 'production') {
  refuse('VERCEL_ENV is production; refusing');
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const number = (value, salt) =>
  crypto
    .createHash('sha1')
    .update(`${salt}:${String(value).trim().toLowerCase()}`)
    .digest()
    .readUInt32BE(0);

function isOwn(email) {
  const [local, domain] = String(email).trim().toLowerCase().split('@');
  return domain === keepDomain && local.split('+')[0] === keepLocal;
}

// An alias this script made, as opposed to one typed in by hand for a test.
// The record behind it was a real person's, so its other details still go.
function isScrubAlias(email) {
  const local = String(email).trim().toLowerCase().split('@')[0];
  return (
    isOwn(email) && /^\+t[0-9a-f]{6,}$/.test(local.slice(keepLocal.length))
  );
}

const seen = new Map();
function alias(email) {
  const lower = email.trim().toLowerCase();
  if (isOwn(lower)) return email;
  if (!seen.has(lower)) {
    // Ten hex digits: across a few thousand addresses, six collide often
    // enough to merge two customers into one.
    const hash = crypto
      .createHash('sha1')
      .update(lower)
      .digest('hex')
      .slice(0, 10);
    seen.set(lower, `${keepLocal}+t${hash}@${keepDomain}`);
  }
  return seen.get(lower);
}

// An alias no other record shares, for the rare record whose usual alias
// is already taken under a unique index (two accounts whose addresses
// differ only by capitals). It no longer links to the same person
// elsewhere, which beats leaving the real address in place.
function aliasOfItsOwn(email, id) {
  const hash = crypto
    .createHash('sha1')
    .update(`${email.trim().toLowerCase()}:${id}`)
    .digest('hex')
    .slice(0, 10);
  return `${keepLocal}+t${hash}@${keepDomain}`;
}

// Made-up values. Each is recognisable as made up, which is what lets a
// second run leave it alone.
const FIRST = [
  'Alex',
  'Avery',
  'Blake',
  'Casey',
  'Devon',
  'Drew',
  'Emerson',
  'Finley',
  'Harper',
  'Jamie',
  'Jordan',
  'Kendall',
  'Logan',
  'Morgan',
  'Parker',
  'Quinn',
  'Reese',
  'Riley',
  'Rowan',
  'Sawyer',
  'Skyler',
  'Taylor',
];
const LAST = [
  'Alder',
  'Aspen',
  'Birch',
  'Cedar',
  'Cypress',
  'Dogwood',
  'Elm',
  'Fir',
  'Hawthorn',
  'Hazel',
  'Hemlock',
  'Juniper',
  'Larch',
  'Linden',
  'Maple',
  'Oak',
  'Pine',
  'Poplar',
  'Spruce',
  'Sycamore',
  'Tamarack',
  'Willow',
];
const FAKE_PHONE = /^\(?920\)?[ .-]?555[ .-]?01\d\d$/;
const FAKE_STREET = /^\d+ Test St$/;
const FAKE_UNIT = /^Unit \d+$/;

function fakeFor(key, parentKey, value) {
  const text = value.trim();
  if (!text) return value;
  switch (key) {
    case 'firstName':
      return FIRST.includes(text)
        ? value
        : FIRST[number(text, 'f') % FIRST.length];
    case 'lastName':
      return LAST.includes(text)
        ? value
        : LAST[number(text, 'l') % LAST.length];
    case 'phone': {
      if (FAKE_PHONE.test(text)) return value;
      const last = String(number(text, 'p') % 100).padStart(2, '0');
      return /^\d+$/.test(text) ? `92055501${last}` : `(920) 555-01${last}`;
    }
    case 'street':
      if (parentKey !== 'shippingAddress' || FAKE_STREET.test(text)) {
        return value;
      }
      return `${100 + (number(text, 's') % 900)} Test St`;
    case 'street2':
      if (parentKey !== 'shippingAddress' || FAKE_UNIT.test(text)) {
        return value;
      }
      return `Unit ${1 + (number(text, 'u') % 40)}`;
    default:
      return value;
  }
}

const isPlain = value =>
  Object.prototype.toString.call(value) === '[object Object]' &&
  !value._bsontype;

// A key a $set path cannot address.
const awkward = key =>
  typeof key === 'string' &&
  (key === '' || key.includes('.') || key[0] === '$');

// Every change one document needs: where, the new value, and the field it
// is in with array positions dropped (for the report).
function changesFor(doc) {
  const changes = [];

  const visit = (value, path, key, parentKey, mine) => {
    if (typeof value === 'string') {
      const isEmail = EMAIL.test(value.trim());
      // A name field holding an email (it happens) is a name field.
      const asEmail = isEmail && key !== 'firstName' && key !== 'lastName';
      const next = asEmail
        ? alias(value)
        : mine
        ? value
        : fakeFor(key, parentKey, value);
      if (next !== value) {
        changes.push({
          path,
          value: next,
          // The address it replaces, kept only to build another alias if
          // this one turns out to be taken.
          email: asEmail ? value : null,
          field: path
            .map(p => (typeof p === 'number' ? '[]' : `.${p}`))
            .join('')
            .slice(1),
        });
      }
    } else if (Array.isArray(value)) {
      value.forEach((item, i) =>
        visit(item, path.concat(i), key, parentKey, mine)
      );
    } else if (value && isPlain(value)) {
      // A record that is one of yours keeps its name, phone and address.
      const email =
        typeof value.email === 'string'
          ? value.email
          : value.customer && typeof value.customer.email === 'string'
          ? value.customer.email
          : null;
      const here =
        mine || (email !== null && isOwn(email) && !isScrubAlias(email));
      for (const [childKey, child] of Object.entries(value)) {
        visit(child, path.concat(childKey), childKey, key, here);
      }
    }
  };

  visit(doc, [], null, null, false);
  return changes;
}

async function main() {
  const client = new MongoClient(url, { useUnifiedTopology: true });
  await client.connect();
  const db = client.db();
  console.log(
    `${
      APPLY ? 'APPLYING' : 'DRY RUN (pass --apply to write)'
    } on ${hostPart} / ${db.databaseName}`
  );
  console.log(`Addresses become ${keepLocal}+t<hash>@${keepDomain}\n`);

  const collections = (await db.listCollections().toArray())
    .map(c => c.name)
    .filter(
      name => !name.startsWith('system.') && name !== 'memberBenefitCodes'
    )
    .sort();

  let total = 0;
  let unreachable = 0;
  let failed = 0;
  let clashes = 0;

  for (const name of collections) {
    const collection = db.collection(name);
    const byField = new Map();
    let docs = 0;

    for await (const doc of collection.find({})) {
      const changes = changesFor(doc);
      if (changes.length === 0) continue;

      const reachable = changes.filter(c => !c.path.some(awkward));
      unreachable += changes.length - reachable.length;
      if (reachable.length === 0) continue;
      docs += 1;
      for (const change of reachable) {
        byField.set(change.field, (byField.get(change.field) || 0) + 1);
      }
      total += reachable.length;

      if (!APPLY) continue;
      // Only the changed fields are written, in batches a single command
      // can carry, so nothing else on the document is rewritten.
      const write = async valueOf => {
        for (let i = 0; i < reachable.length; i += 2000) {
          const set = {};
          for (const change of reachable.slice(i, i + 2000)) {
            set[change.path.join('.')] = valueOf(change);
          }
          await collection.updateOne({ _id: doc._id }, { $set: set });
        }
      };
      try {
        try {
          await write(change => change.value);
        } catch (error) {
          if (error.code !== 11000) throw error;
          await write(change =>
            change.email ? aliasOfItsOwn(change.email, doc._id) : change.value
          );
          clashes += 1;
        }
      } catch (error) {
        failed += 1;
        console.error(`  ${name}/${doc._id}: NOT updated (${error.message})`);
      }
    }

    if (byField.size === 0) continue;
    console.log(`${name}: ${docs} document(s)`);
    for (const [field, count] of [...byField].sort()) {
      console.log(`  ${field}  ${count}`);
    }
  }

  // Codes in flight are worthless once their emails change.
  const codes = await db.collection('memberBenefitCodes').countDocuments();
  if (codes > 0) {
    console.log(`memberBenefitCodes: ${codes} record(s) to delete`);
    if (APPLY) await db.collection('memberBenefitCodes').deleteMany({});
  }

  console.log(
    `\n${total} value(s) ${APPLY ? 'rewritten' : 'would be rewritten'}; ${
      seen.size
    } distinct address(es) aliased`
  );
  if (clashes > 0) {
    console.log(
      `${clashes} record(s) got an alias of their own because the usual one was taken under a unique index.`
    );
  }
  if (unreachable > 0) {
    console.error(
      `${unreachable} value(s) sit under a field name containing "." or "$" and were NOT changed. Fix those by hand.`
    );
  }
  if (failed > 0) {
    console.error(
      `${failed} document(s) could NOT be updated and still hold real details; see above.`
    );
  }
  await client.close();
  if (unreachable > 0 || failed > 0) process.exit(1);
}

main().catch(error => {
  console.error(error.message || error);
  process.exit(1);
});
