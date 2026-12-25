#!/usr/bin/env node
/**
 * The way back from a file for each phone (the folder relay.json.d) to the one file an older release reads (relay.json), so that
 * going back to one keeps every reminder waiting. Run it with the relay stopped, on the folder that holds relay.json.d, as root or
 * as the relay's own user (relay/README.md, "Going back to an older release"):
 *   node relay/way-back.mjs /var/lib/annai-relay
 * It prints counts, never a line of a file, and deletes nothing: the folder is set aside under another name. Cut off, run it again.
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

const text = JSON.stringify({ v: 1, objects });
const there = await readFile(file, 'utf8').catch(none);
/** A file cut off part way doesn't parse, and is written anew. @param {string} s */
const whole = (s) => {
  try {
    JSON.parse(s);
    return true;
  } catch {
    return false;
  }
};
// A whole one that says something else may be what an older relay has written since: it is not written over.
if (there !== null && there !== text && whole(there)) {
  console.error(`${file} is there already and holds something else than ${folder}: nothing was changed.`);
  process.exit(1);
}

const fh = await open(file, 'w', 0o600);
try {
  await fh.writeFile(text);
  // The relay's user, not whoever runs this, so the older release can read it.
  const owner = await stat(folder);
  await fh.chown(owner.uid, owner.gid);
  await fh.sync();
} finally {
  await fh.close();
}
const aside = `${folder}.before-way-back-${Date.now()}`;
await rename(folder, aside); // else a later start of a newer release would read both
const waiting = Object.values(objects).reduce((n, o) => n + Object.keys(o.data).filter((k) => k.startsWith('m:')).length, 0);
console.log(`${Object.keys(objects).length} phones, ${waiting} reminders waiting, now in ${file}. The folder is set aside as ${aside}.`);
