#!/usr/bin/env node
/**
 * The way back from a file for each phone (the folder relay.json.d) to the one file an older release reads (relay.json), so that
 * going back to one keeps every reminder waiting. Run it with the relay stopped, on the folder that holds relay.json.d, as root or
 * as the relay's own user (relay/README.md, "Going back to an older release"):
 *   node relay/way-back.mjs /var/lib/annai-relay
 * It prints counts, never a line of a file, and deletes nothing: the folder is set aside under another name. What relay.json
 * already holds is kept, and a phone in both keeps relay.json's. Cut off, run it again.
 */
import { readFile, readdir, stat, open, rename } from 'node:fs/promises';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) {
  console.error('Give the folder that holds relay.json.d: node relay/way-back.mjs /var/lib/annai-relay');
  process.exit(1);
}
const folder = join(dir, 'relay.json.d');
const file = join(dir, 'relay.json');
const none = (/** @type {any} */ e) => {
  if (e?.code === 'ENOENT') return null;
  throw e;
};

const names = await readdir(folder).catch(none);
if (!names) {
  console.error(`There is no ${folder} (a way back that finished has set it aside): nothing was changed.`);
  process.exit(1);
}

/** @type {Record<string, { data: Record<string, unknown>, alarm: number }>} */
const objects = {};
for (const n of names) {
  if (!n.endsWith('.json')) continue;
  try {
    const { data = {} } = JSON.parse(await readFile(join(folder, n), 'utf8'));
    // An older release wakes a phone only at the time its file has, which a stop can leave too late: at once, so it looks and sets its own.
    objects[n.slice(0, -5)] = { data, alarm: 0 };
  } catch {
    console.warn(`${join(folder, n)} can't be read: it is left out, and stays with the folder.`);
  }
}

// What relay.json holds is laid over the folder's, a phone at a time, as the take-over at a start does: after a way back that was
// forgotten, it is what the older relay has kept since. One that doesn't parse was cut off part way, and counts as empty.
const there = await readFile(file, 'utf8').catch(none);
try {
  for (const [name, o] of Object.entries(JSON.parse(there ?? '{}').objects ?? {})) objects[name] = { .../** @type {any} */ (o), alarm: 0 };
} catch {
  // cut off
}

// Written beside it and renamed over it: relay.json may hold the only copy of what the older relay kept, so a run cut off leaves it whole.
const tmp = `${file}.way-back.tmp`;
const fh = await open(tmp, 'w', 0o600);
try {
  await fh.writeFile(JSON.stringify({ v: 1, objects }));
  // The relay's user, not whoever runs this, so the older release can read it.
  const owner = await stat(folder);
  await fh.chown(owner.uid, owner.gid);
  await fh.sync();
} finally {
  await fh.close();
}
await rename(tmp, file);
const aside = `${folder}.before-way-back-${Date.now()}`;
await rename(folder, aside); // else a later start of a newer release would read both
const waiting = Object.values(objects).reduce((n, o) => n + Object.keys(o.data).filter((k) => k.startsWith('m:')).length, 0);
console.log(`${Object.keys(objects).length} phones, ${waiting} reminders waiting, now in ${file}. The folder is set aside as ${aside}.`);
