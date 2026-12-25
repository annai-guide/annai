/**
 * Durable Objects in memory, for running the relay in Node (relay/serve.mjs) and for its tests: a
 * namespace whose objects keep their storage in a Map, and whose alarms fire on timers (or, with
 * timers off, when runDue is called by a test that moves its own clock). Values are copied in and
 * out, as Cloudflare's storage does. Given a file's name, every change is written before it is
 * answered, each object to a file of its own, as Cloudflare keeps each apart, and load() brings it
 * all back after a restart. Not used on Cloudflare.
 */
import { readFile, readdir, open, rename, mkdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/** The longest wait setTimeout holds; a longer one is waited in steps. */
const LONGEST = 2 ** 31 - 1;
/** Cloudflare's storage takes at most this many keys in one put or delete. */
export const MAX_KEYS = 128;

/** @param {number} n */
function allowed(n) {
  if (n > MAX_KEYS) throw new Error(`Durable Object storage takes at most ${MAX_KEYS} keys a call; this was ${n}.`);
}

export class MemoryStorage {
  /** @type {Map<string, any>} */
  #data = new Map();
  /** @type {number | null} */
  alarm = null;
  #changed;
  #saved;
  /**
   * @param {() => void} [changed] told when the alarm is set or deleted
   * @param {() => Promise<void>} [saved] awaited after every change, until it is written down
   */
  constructor(changed = () => {}, saved = async () => {}) {
    this.#changed = changed;
    this.#saved = saved;
  }
  /** @param {string} key */
  async get(key) {
    return structuredClone(this.#data.get(key));
  }
  /** @param {string | Record<string, any>} key @param {any} [value] */
  async put(key, value) {
    if (typeof key === 'string') {
      this.#data.set(key, structuredClone(value));
    } else {
      allowed(Object.keys(key).length);
      for (const [k, v] of Object.entries(key)) this.#data.set(k, structuredClone(v));
    }
    await this.#saved();
  }
  /** @param {string | string[]} key */
  async delete(key) {
    if (!Array.isArray(key)) {
      const had = this.#data.delete(key);
      await this.#saved();
      return had;
    }
    allowed(key.length);
    let n = 0;
    for (const k of key) if (this.#data.delete(k)) n++;
    await this.#saved();
    return n;
  }
  /** As Cloudflare's: by prefix, in key order (reverse: from the end), at most limit. @param {{ prefix?: string, limit?: number, reverse?: boolean }} [o] @returns {Promise<Map<string, any>>} */
  async list({ prefix = '', limit = Infinity, reverse = false } = {}) {
    const keys = [...this.#data.keys()].filter((k) => k.startsWith(prefix)).sort();
    if (reverse) keys.reverse();
    return new Map(keys.slice(0, limit).map((k) => [k, structuredClone(this.#data.get(k))]));
  }
  /** Everything stored goes; the alarm stays, as on Cloudflare. */
  async deleteAll() {
    this.#data.clear();
    await this.#saved();
  }
  async getAlarm() {
    return this.alarm;
  }
  /** @param {number | Date} t */
  async setAlarm(t) {
    this.alarm = Number(t);
    this.#changed();
    await this.#saved();
  }
  async deleteAlarm() {
    this.alarm = null;
    this.#changed();
    await this.#saved();
  }
  /** Every key stored, sorted (tests). */
  keys() {
    return [...this.#data.keys()].sort();
  }
  /** What is stored and the alarm, as plain data for a file; null when there is neither. */
  snapshot() {
    return this.#data.size || this.alarm !== null ? { data: Object.fromEntries(this.#data), alarm: this.alarm } : null;
  }
  /** Puts back what snapshot() gave, without saving it again. @param {{ data?: Record<string, any>, alarm?: number | null }} s */
  restore(s) {
    this.#data = new Map(Object.entries(s.data ?? {}));
    this.alarm = typeof s.alarm === 'number' ? s.alarm : null;
  }
}

/**
 * Writes what an object holds to a file, readable by its owner alone, or removes the file when it
 * holds nothing: each change waits for a write that began after it, and changes made while one is
 * being written share the next.
 * @param {string} file @param {() => any} contents
 */
function fileSaver(file, contents) {
  /** @type {Promise<void> | null} */
  let next = null;
  /** @type {Promise<void>} */
  let last = Promise.resolve();
  // The new file is on the disk before it replaces the old, and the replacing before the change is
  // answered: after a crash, XFS can bring back a file renamed in its last half minute empty, and the
  // relay would then refuse to start.
  const write = async () => {
    const dir = dirname(file);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const kept = contents();
    if (kept) {
      const tmp = `${file}.${process.pid}.tmp`;
      const fh = await open(tmp, 'w', 0o600);
      try {
        await fh.writeFile(JSON.stringify(kept));
        await fh.sync();
      } finally {
        await fh.close();
      }
      await rename(tmp, file);
    } else {
      await rm(file, { force: true });
    }
    const folder = await open(dir, 'r');
    try {
      await folder.sync();
    } finally {
      await folder.close();
    }
  };
  return () => {
    if (next) return next;
    const mine = last.then(async () => {
      next = null;
      await write();
    });
    next = mine;
    last = mine.catch(() => {});
    return mine;
  };
}

/**
 * @param {any} Class a Durable Object class: new Class({ storage }, env), with fetch(req) and alarm()
 * @param {any} env @param {{ now?: () => number, timers?: boolean, file?: string }} [o]
 *   file: where everything is kept, so a restart (load()) forgets nothing: in the folder of that name with .d after it, a file for each object
 */
export function memoryNamespace(Class, env, { now = () => Date.now(), timers = true, file } = {}) {
  /** @typedef {{ obj: any, storage: MemoryStorage, save: () => Promise<void>, timer: ReturnType<typeof setTimeout> | null, busy?: boolean }} Entry */
  /** @type {Map<string, Entry>} */
  const objects = new Map();
  /** Alarms running now, which close() waits for. @type {Set<Promise<void>>} */
  const running = new Set();
  let closed = false;
  /** @param {Entry} o */
  const arm = (o) => {
    if (!timers || closed) return;
    if (o.timer) clearTimeout(o.timer);
    o.timer = null;
    if (o.storage.alarm === null) return;
    const step = () => {
      const left = /** @type {number} */ (o.storage.alarm) - now();
      if (left > 0) {
        o.timer = setTimeout(step, Math.min(left, LONGEST));
        return;
      }
      o.timer = null;
      // One alarm of an object at a time, as Cloudflare runs them: one that comes due meanwhile runs when this one ends,
      // or what is being sent now would be sent a second time.
      if (o.busy) return;
      o.busy = true;
      o.storage.alarm = null;
      const run = Promise.resolve()
        .then(() => o.obj.alarm())
        .catch((/** @type {unknown} */ e) => console.warn('the relay alarm failed', e))
        .finally(() => {
          running.delete(run);
          o.busy = false;
          arm(o);
        });
      running.add(run);
    };
    step();
  };
  /** @param {string} name @returns {Entry} */
  const object = (name) => {
    const had = objects.get(name);
    if (had) return had;
    /** @type {Entry} */
    const o = { obj: null, storage: /** @type {any} */ (null), save: file ? fileSaver(join(`${file}.d`, `${name}.json`), () => o.storage.snapshot()) : async () => {}, timer: null };
    o.storage = new MemoryStorage(() => arm(o), o.save);
    o.obj = new Class({ storage: o.storage }, env);
    objects.set(name, o);
    return o;
  };
  return {
    /** @param {string} name */
    idFromName: (name) => ({ name, toString: () => name }),
    /** @param {{ name: string }} id */
    get: (id) => {
      const o = object(id.name);
      return { fetch: (/** @type {Request} */ req) => o.obj.fetch(req) };
    },
    objects,
    /** Brings back what the files hold, and arms each alarm (one already due fires at once). */
    async load() {
      if (!file) return;
      const none = (/** @type {any} */ e) => {
        if (e?.code === 'ENOENT') return null;
        throw e;
      };
      /** What a file holds; null when there is none. */
      const read = async (/** @type {string} */ path) => JSON.parse((await readFile(path, 'utf8').catch(none)) ?? 'null');
      for (const n of (await readdir(`${file}.d`).catch(none)) ?? []) {
        const path = join(`${file}.d`, n);
        if (n.endsWith('.tmp')) await rm(path); // left by a stop in the middle of a write: the phone's own file is whole
        if (!n.endsWith('.json')) continue;
        try {
          const kept = await read(path);
          if (!kept) throw new Error('nothing in it');
          object(n.slice(0, -5)).storage.restore(kept);
        } catch (e) {
          // One phone's file: it is set aside for the operator, and the other phones' reminders go on.
          await rename(path, `${path}.unreadable`);
          console.warn(`The relay can't read ${path} (${/** @type {any} */ (e)?.code ?? 'not what it wrote'}). It is set aside as ${path}.unreadable; the other phones' reminders go on.`);
        }
      }
      // Until December 2026 one file held every object. Each gets its own, then that one goes; no alarm runs before, so a stop on the way starts over from it.
      const old = await read(file).catch((e) => {
        throw new Error(`The relay's data file ${file} can't be read (${e.message}). Move it aside to start without it.`);
      });
      if (old) {
        for (const [name, s] of Object.entries(old.objects ?? {})) {
          const o = object(name);
          o.storage.restore(/** @type {any} */ (s));
          await o.save();
        }
        await rm(file);
      }
      for (const o of objects.values()) {
        // Each looks at its reminders once and sets its next time, whatever time its file has: a stop can come while an
        // alarm runs, or after a reminder is written and before its time is.
        o.storage.alarm = now();
        arm(o);
      }
    },
    /** Fires every alarm due by now, and those they set for now, as Cloudflare would (a test that moves its own clock). */
    async runDue() {
      for (let round = 0; round < 100; round++) {
        const due = [...objects.values()].filter((o) => o.storage.alarm !== null && o.storage.alarm <= now());
        if (!due.length) return;
        for (const o of due) {
          o.storage.alarm = null;
          await o.obj.alarm();
        }
      }
    },
    /** Every reminder waiting, in every object (tests). @returns {Promise<any[]>} */
    async waiting() {
      const out = [];
      for (const o of objects.values()) out.push(...(await o.storage.list({ prefix: 'm:' })).values());
      return out;
    },
    /**
     * Stops the timers (a runner closing), then waits for the alarms already running: what they
     * send is written down before a restart reads the file, and the times they set wait for it.
     */
    async close() {
      closed = true;
      for (const o of objects.values()) {
        if (o.timer) clearTimeout(o.timer);
        o.timer = null;
      }
      await Promise.all(running);
    },
  };
}
