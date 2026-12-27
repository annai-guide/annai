import { quote } from '../agent/blocks.js';
import { reaches } from '../agent/transcript.js';
import { meters, keep, fixOf, kmText, span, KEEP_M, KEEP_MS } from './geo.js';
import { ActivityTracker, STILL_BELOW, WALK_BELOW, FAST_FROM, SETTLE_MS, LEAVE_FAST_MS, waySpeed } from './activity.js';
import { TRIGGERS, SAME_DRIVE_MS, sameDrive, circleOf } from './triggers.js';
import { PLAN, planOf, planItemWords, planned, plainReminder, onScreen, atEnd } from './plan-watches.js';
import { readWatches, saveWatch, removeWatch, newWatchId, repeats, expired, watchPath, WATCH_FILE, WATCH_DIR } from './watches.js';
import { realClock } from './clock.js';
import { readAppSettings, updateAppSettings } from '../settings.js';
import { notJSON } from '../workspace.js';
import { logEvent } from '../events.js';
import { ME, SYS_DEVICE, ensureDeviceScope, listTrips, talks, tripMirror, fileEnd } from '../scopes.js';
import { PLAN_FILE, BOOKING_FILE } from '../plan.js';
import { validZone, deviceZone, isoInZone, timeIn, nextDay, dueWords } from '../time.js';
import { phaseOf } from '../timeline.js';
import { validate } from '../schema.js';
import { tsv } from '../tsv.js';
import { isArrival } from '../after/stamps.js';
import { SIMULATION } from './simulate.js';
import { t } from '../l10n.js';
import { thrownWords } from '../errors.js';

/**
 * Live mode (spec §11): where the user is and what they are doing, the watches and the plan's own
 * reminders, and reminders that work without a model (§11.3, §17). The core never touches the DOM
 * (§3): sensors are registry items of kind "sensor", so the phone's sensors and a simulation
 * (§13, §18) are interchangeable.
 * @typedef {import('./geo.js').Fix} Fix
 * @typedef {import('./activity.js').Change} Change
 * @typedef {import('./triggers.js').TriggerType} TriggerType
 * @typedef {import('./triggers.js').Moment} Moment
 * @typedef {import('./triggers.js').Firing} Firing
 * @typedef {import('./watches.js').Watch} Watch
 * @typedef {{ scope: string, watch: Watch, type: TriggerType, firing: Firing, late: number, away?: 'start' | 'shown', fallback: string, say?: import('./plan-watches.js').PlanSay }} Fired
 *   late: minutes after it came due, in a catch-up; away: how annai was away then
 * @typedef {{ watch: string, text: string, cue?: boolean, plan?: import('./plan-watches.js').PlanSay, prepared?: { path: string, title: string } }} Reminder  plan: a plan watch's, its data for the user's words;
 *   prepared: a piece Shiori wrote ahead on a plan item, said as written (plan ahead): the item's path and title
 * @typedef {{ target: string | null, wake: (w: any) => Promise<void>, remind: (list: Reminder[], scope?: string, o?: { urgent?: boolean, aloud?: boolean }) => Promise<unknown>,
 *   holdVoice?: () => void, on: (kind: 'event' | 'open', fn: (e: any) => void) => () => void, scope?: string, owedReminders?: (Reminder & { answer?: boolean })[] }} AgentLike  the Agent, as live mode uses it;
 *   scope, owedReminders: the open conversation as it has read it, and what its log still owes the traveller (Halves)
 * @typedef {{ kind: 'location' | 'visibility' | 'connectivity', start: (emit: (x: any) => void) => (() => void) | void }} Sensor
 *   location emits { lat, lng, accuracy, speed?, heading? }, or { error: 'denied' | 'unavailable', message };
 *   visibility emits true or false; connectivity true (online) or false
 * @typedef {{ key: string, scope: string, watch: string, due: number, when: string, text: string, shown?: string, start?: number, what?: string, says?: string, here?: boolean }} Mirrored
 *   a reminder a closed annai can still give through the push relay (spec §11.6): key names it and, for the plan's, the item's time;
 *   when: its due time as both halves read it (dueWords), in its own zone: a time watch's as written, a plan reminder's in its item's;
 *   text: what Koe's view reads (a plan's in annai's English; Shiori's as she wrote them), and shown what the push says, as annai's card does (plainReminder):
 *   a plan's in the screens' words, made from its data, anyone else's as plain words; start and what: a "coming up" item's, for the minutes left and the
 *   item in the screens' words, which the service worker words (sw.js); says: a plan reminder's (saysOf); here: annai says it itself when its time comes while it is open
 *   (time watches, and the plan of the trip in play), so a sync just before it leaves it to annai; false for the plans of an open trip that isn't
 *   happening and of the next trip, which only the relay gives
 * @typedef {{ key: string, scope: string, watch: string, body: string, own?: true }} InHand  a reminder annai has in hand as it goes out of view (#handOver), under its Mirrored's key, in the screens' words;
 *   own: the log still owes it, so annai gives it itself too, and its notification closes then
 * @typedef {{ kind: 'shown' | 'opened' | 'changed', key?: string, scope?: string, watch?: string, at?: number, title?: string, body?: string, test?: boolean, stale?: boolean, t?: number }} PushNews
 *   what the service worker saw: a notification shown or opened, or the subscription renewed; t, when
 */

/** A stop: staying within this many meters of where it began. */
export const STOP_M = 100;
/** A position this old no longer says where the user is. */
export const FRESH_MS = 10 * 60_000;
/** While live, the clock looks again at least this often (arrival estimates change with time). */
export const RECHECK_MS = 60_000;
/** Voice stays on this long after moving fast ends (a light, a queue); then the drive has ended. */
export const VOICE_HOLD_MS = 2 * 60_000;
/** While live and nothing changes, the activity is logged this often. */
export const HEARTBEAT_MS = 5 * 60_000;
/** While moving, the odometer is logged this often (km). */
const SAVE_KM = 1;
/** The one timer waits at most a day, whatever is planned weeks ahead: the clock can't hold much longer. */
export const MAX_WAIT_MS = 86_400_000;
/** After coming back on screen, catch-up waits this long for a GPS fix (spec §11.4). */
export const FIX_WAIT_MS = 15_000;
/** A firing this long after it came due is labelled late (spec §11.4: "late by N min"). */
export const LATE_MS = 2 * 60_000;
/** An arrival's place is named for its stamp (spec §13) by a plan place this close… */
export const STAMP_PLAN_M = 300;
/** …or by a place a namer (the offline pack) knows this close (choice 1). */
export const STAMP_POI_M = 500;
const NEAR_M = 2000;
const MIN = 60_000;
/** annai's trigger types, by name. */
const TYPES = new Map(TRIGGERS.map((x) => [x.type, x]));
/** @param {number} x */
const round6 = (x) => Math.round(x * 1e6) / 1e6;
const round3 = (/** @type {number} */ x) => Math.round(x * 1e3) / 1e3;

/** How long before its firing came due a notification may have been shown and still be for it. */
const SHOWN_SLACK_MS = 60_000;
/** A watch that is a reminder, not a cue for Shiori: a time watch's, or the plan's leave, running late, coming up and an item's end, which is annai's own line (spec §11.3). @param {Watch} w */
const reminds = (w) => w.when.type === 'time' || w.when.type === 'every' || (w.when.type === 'plan' && ['leave', 'late', 'coming-up', 'ended'].includes(String(w.when.event)));
/** annai's words for a firing, with the cue mark for any but a reminder (reminds): a reminder is owed until she tells the user, a cue until a model answers. @param {Fired} x @returns {Reminder} */
const fallbackOf = (x) => ({ watch: x.watch.id, text: x.fallback, ...(x.say ? { plan: x.say } : {}), ...(reminds(x.watch) ? {} : { cue: true }) });
/** A reminder's name at the relay and on the phone (#keyOf). @param {string} scope @param {string} id its watch's @param {number | null} [at] for the plan's, the item's time */
const named = (scope, id, at) => (typeof at === 'number' ? `${scope}|${id}|${at}` : `${scope}|${id}`);
/** Whether a position still says where the user is at `now`: one they gave themselves, or a fix no older than FRESH_MS. @param {Fix} f @param {number} now */
const fresh = (f, now) => f.source === 'manual' || now - f.at <= FRESH_MS;
/** The same place, for an arrival and its count (plan ahead, part 3, §3.3): the exact lat, lng and name, the one notion both read (spent, #loadPlan).
 * Not a circle, as a town's other places often sit within 300 m of each other; and the name too, as two stalls in one hall have one point. Two
 * with no place are the same. @param {any} a @param {any} b */
const samePlace = (a, b) => a?.lat === b?.lat && a?.lng === b?.lng && a?.name === b?.name;
/** Fired, and at p when given: one kept with no place counts as there (spent, Moment.fired). @param {any} f @param {any} [p] */
const madeAt = (f, p) => Boolean(f) && (!p || !f.place || samePlace(f.place, p));

export class Live {
  /** Live mode is on (spec §11.1). */
  on = false;
  /** @type {Fix | null} the last position */
  fix = null;
  /** @type {import('./activity.js').Activity} */
  activity = 'unknown';
  /** km travelled while walking or moving fast */
  odometer = 0;
  /** @type {import('./triggers.js').Stop | null} where the user has stayed, and since when */
  stop = null;
  /** @type {'off' | 'waiting' | 'ok' | 'denied' | 'unavailable'} */
  gps = 'off';
  /** What the GPS said when it failed. */
  gpsMessage = '';
  /** annai is on screen. */
  shown = true;
  /** The phone has a connection. */
  online = true;
  /** Name a point for the now block, besides the plan's places (the offline pack adds one). @type {((p: { lat: number, lng: number }) => { name: string, m: number } | null)[]} */
  namers = [];
  #tracker = new ActivityTracker();
  /** @type {number | null} when moving fast last ended: the triggers' same-drive rule reads it */
  #fastEnded = null;
  /** @type {number | null} when voice's hold after that is over: the drive has ended, once, then */
  #voiceLapse = null;
  /** The check that found the drive ended is under way: what it fires is said with voice as it was. */
  #driveEnding = false;
  /** Voice was turned off during this drive: it stays off until the drive ends (past a bound end, until a good fix says). */
  #hushed = false;
  /**
   * A drive's end whose hold ran out before this page opened: it waits at most FIX_WAIT_MS (from the catch-up) for a good fix, and dies if she is driving; with none it ends
   * (going off is the safe way). A choice of voice's since the page opened cancels it.
   */
  #late = false;
  /**
   * The record says moving fast but is too old to: held as for any gap; until a reading decides, unknown shows and voice isn't held.
   * 'owed': voice is yet to hear the end, at its change; 'told': it did, a voice choice cancelled it, or a silent end left nothing to tell.
   * @type {'owed' | 'told' | null}
   */
  #stale = null;
  /** @type {number | null} until when a 'due' end waits for a good fix */
  #dueBy = null;
  /** Voice hears a drive's end. An end no one was there to hear yet (found as annai starts) waits for it. @type {Set<() => void>} */
  #driveEnds = new Set();
  #driveEndOwed = false;
  /** @type {number | null} when a state entry was last logged, while live */
  #stateAt = null;
  /** The odometer when the record was last written, km. */
  #savedKm = 0;
  /** @type {string | null} the activity read back at start */
  #restored = null;
  /** @type {Fix | null} the last location point kept (spec §4.5); at: when the log last had them there (#stood) */
  #kept = null;
  /** @type {number | null} the last good fix since then, which found them still there */
  #near = null;
  /** @type {Fix | null} where the odometer last counted from */
  #odo = null;
  /** @type {string | null | undefined} the trip in play as last followed (#play): its plan is loaded; undefined: none yet */
  #trip = undefined;
  /** @type {Map<string, { start?: string, end?: string, talked: number | null }>} the active trips #play chooses among */
  #rows = new Map();
  /** @type {string | null} the standing draft: open, it takes no points and isn't play (chats.js) */
  #draft = null;
  /** @type {Map<string, Watch[]>} by scope */
  #watches = new Map();
  /** @type {Watch[]} the trip in play's plan watches */
  #plan = [];
  /** Live may be older than the store: it has not read yet, or a read after a change failed. */
  #behind = true;
  /** @type {{ name: string, lat: number, lng: number }[]} */
  #places = [];
  /** @type {Map<string, Record<string, any>>} each watch's memory, by scope and id */
  #mem = new Map();
  /** @type {Map<string, { at: number, place: any, for?: number, km?: number }>} each watch's last firing, from the log; for: the plan item's time it was for; km: the odometer then */
  #fired = new Map();
  /** @type {Set<string>} live mode's own failures already told, so each is told once */
  #told = new Set();
  /** @type {any} */
  #timer = null;
  /** @type {Promise<unknown>} */
  #work = Promise.resolve();
  /** @type {Set<() => void>} */
  #changes = new Set();
  /** @type {Set<() => void>} */
  #activityChanges = new Set();
  /** @type {Set<any>} */
  #sensorsOn = new Set();
  /** @type {Map<any, () => void>} the location sensors running, and how to stop each */
  #gpsOn = new Map();
  /** @type {(() => void)[]} */
  #offs = [];
  /** @type {{ since: number, from: Fix | null } | null} when annai went off screen, and where the user was */
  #away = null;
  /** @type {{ how: 'start' | 'shown', since: number | null, from: Fix | null, fired: Fired[], timer: any } | null} a catch-up collecting what fires (spec §11.4) */
  #catch = null;
  /** The first fix after annai was away is still to come: the way since then counts at once, whenever it comes. */
  #back = false;
  /** @type {{ scope: string, text: string }[]} what fired while there was no connection */
  #held = [];
  /** @type {number | null} when the connection went */
  #offlineSince = null;
  /** @type {Set<(level: 'calm' | 'prompt' | 'urgent') => void>} */
  #reminderChanges = new Set();
  /** start has tried its first read. */
  #loaded = false;
  /** Settles tripsRead. */
  #readTried = () => {};
  /**
   * Settles once start() has tried its first read of the trips, or failed before it: from then the trip in play (play) is chosen from them, where until
   * then the open conversation stands in for it, and passed() holds the spots whose piece was made before this start (the log's firings recalled). A cold
   * load at "#/now" waits for it (shell.js), and so do the screens that read passed() or spent(), each for its whole first draw: home's card, the conversation's
   * Next line, the Itinerary (whose piece lines are read last), Driving's strip and an item's details (start is not awaited at boot). A first read that fails settles it too,
   * with what was read (#follow catches it, #missed tells it): passed() may then lack spots until the next read of the trips, which tries again.
   * @type {Promise<void>}
   */
  tripsRead = new Promise((done) => { this.#readTried = () => done(undefined); });
  /** start() is starting the sensors: what they say at once is so before its catch-up. */
  #starting = false;
  /** @type {Map<string, { t: number, at?: number }>} reminders whose notification the phone showed, by key: when, and the time it was for (spec §11.6) */
  #notified = new Map();
  /** @type {{ scope: string, text: string }[]} notifications the user opened, for the next catch-up wake */
  #openedNews = [];
  /** @type {Set<string>} reminders the phone was shown as annai went out of view while the log owed them (#handOver), by key: once for each firing */
  #rang = new Set();
  /** @type {Promise<unknown>} the phone being shown them */
  #handing = Promise.resolve();
  /** @type {{ clock: import('./clock.js').Clock, timeZone: () => string, trip: string, odometer: number } | null} while a simulation runs: the device's clock, zone and odometer, and its trip */
  #sim = null;
  /** @type {Set<string>} simulations' trips (trip.json "simulation": true), still outside their run */
  #still = new Set();

  /**
   * @param {{ store: import('../types.js').Store, ws: import('../workspace.js').Workspace, registry: import('../registry.js').Registry,
   *   agent: AgentLike, clock?: import('./clock.js').Clock, timeZone?: () => string, news?: () => Promise<PushNews[]>, problem?: (e: unknown) => void,
   *   close?: (keys: string[]) => void, handOver?: (list: InHand[]) => Promise<string[]>, closeGiven?: (owed: string[]) => void, keep?: { get(): any, set(r: any): void } }} c
   *   news: what the service worker saw while annai was away, read at each catch-up (spec §11.6);
   *   problem: live mode's own work failed (a log that can't be written), for a card: each kind is told once;
   *   close: closes the phone's notifications for these reminders, doubles a catch-up read;
   *   handOver: shows these as the phone's notifications, with sound (#handOver); the keys of those it showed;
   *   closeGiven: closes the notifications of reminders that are annai's own to give, but for these, owed yet;
   *   keep: holds the drive's one record (#log) on this device, synchronously
   */
  constructor({ store, ws, registry, agent, clock = realClock(), timeZone = deviceZone, news = async () => [], problem = () => {}, close = () => {}, handOver = async () => [], closeGiven = () => {}, keep = { get: () => null, set: () => {} } }) {
    this.store = store;
    this.ws = ws;
    this.registry = registry;
    this.agent = agent;
    this.clock = clock;
    this.timeZone = timeZone;
    this.news = news;
    this.problem = problem;
    this.close = close;
    this.handOver = handOver;
    this.closeGiven = closeGiven;
    this.keep = keep;
  }

  /** Follows the sensors, the watches and the plan, from the switch as it was left (choice 11). */
  async start() {
    try {
      await this.#start();
    } finally {
      this.#readTried(); // a start that failed before its first read: the open conversation stays the stand-in
    }
  }

  async #start() {
    this.on = Boolean((await readAppSettings(this.ws)).live?.on);
    this.#restore(); // before anyone can read the activity
    this.#offs.push(
      this.registry.add('live', 'activity', {
        now: () => (this.on ? this.activity : 'unknown'),
        held: () => this.#driving() && !this.#hushed,
        hush: (/** @type {boolean} */ on) => this.#hush(on),
        onDriveEnd: (/** @type {() => void} */ fn) => {
          this.#driveEnds.add(fn);
          if (this.#driveEndOwed) this.#tellDriveEnd();
          return () => { this.#driveEnds.delete(fn); };
        },
        onChange: (/** @type {() => void} */ fn) => {
          this.#activityChanges.add(fn);
          return () => { this.#activityChanges.delete(fn); };
        },
      }),
      this.ws.onChange((c) => this.#changed(c)),
      // Another trip opened: its plan's reminders are looked at at once (spec §11.3). A line said moves the trip in play at once.
      this.agent.on('open', () => this.#rowsMoved()),
      this.agent.on('event', (/** @type {{ type: string, data?: any }} */ e) => {
        if (talks(e)) this.#rowsMoved();
        if (reaches(e) || e.type === 'reminder' || e.type === 'reminder.told') this.#closeGiven(); // what settles a reminder (Transcript #owing)
      }),
      this.registry.onChange(() => this.#sensors()),
    );
    await this.#run(async () => {
      await ensureDeviceScope(this.store, this.clock.now());
      await this.#follow();
      this.#loaded = true;
      this.#readTried(); // the plan loaded and the log's firings recalled: what passed() says is so from here, and the screens that read it wait for this (tripsRead)
      const last = await this.#lastSeen().catch((e) => { this.#missed(e); return { since: null, from: null }; });
      this.#starting = true;
      try {
        this.#sensors();
      } finally {
        this.#starting = false;
      }
      await this.#catchUp({ ...last, how: 'start' });
    });
  }

  /** Stops everything it started. */
  dispose() {
    this.#gpsStop();
    this.#clearTimer();
    for (const off of this.#offs.splice(0)) {
      try {
        off();
      } catch {
        // already gone
      }
    }
  }

  /** The trip in play: whose plan reminds and where the road goes. */
  get play() {
    return this.#play();
  }

  /** Moving fast starting now would continue the drive that just ended: a light, not a new drive. */
  get sameDrive() {
    return sameDrive(this.#fastEnded, this.clock.now());
  }

  /** A simulation has live mode now (spec §13). */
  get simulating() {
    return this.#sim !== null;
  }

  /**
   * A simulation takes live mode over (spec §13, choice 10): its clock and zone, and only its own sensors, from nothing known. Live mode is on
   * for it through setLive without saving the switch, and does nothing while another trip is open. The function returned gives live mode back.
   * @param {{ clock: import('./clock.js').Clock, timeZone: () => string, trip: string }} s trip: the simulation's own
   * @returns {Promise<() => Promise<void>>}
   */
  async simulate({ clock, timeZone, trip }) {
    await this.#run(async () => {
      if (this.#sim) throw new Error(t`A simulation is already running.`);
      this.#gpsStop();
      this.#quiet();
      this.#sim = { clock: this.clock, timeZone: this.timeZone, trip, odometer: this.odometer };
      this.clock = clock;
      this.timeZone = timeZone;
      this.#fresh(false);
      // Its trip's plan and watches are in play now (they were still while it was being opened).
      this.#behind = true;
      await this.#check();
    });
    let given = false;
    return async () => {
      if (given) return;
      given = true;
      await this.#run(async () => {
        const was = this.#sim;
        if (!was) return;
        this.#gpsStop();
        this.#quiet();
        this.#sim = null;
        this.clock = was.clock;
        this.timeZone = was.timeZone;
        this.#fresh(Boolean((await readAppSettings(this.ws)).live?.on));
        this.odometer = this.#savedKm = was.odometer; // the simulation's own stayed apart
        if (this.on) this.#stateAt = this.clock.now();
        // Its trip is still again: its watches and plan wait for no real clock.
        await this.#loadPlan(null);
        this.#behind = true;
        if (this.on && this.shown) this.#gpsStart();
        await this.#check();
        this.#tellReminders('prompt'); // the relay follows real time again
      });
    };
  }

  /** Stops the timer and any catch-up, on the clock they were set on. */
  #quiet() {
    this.#clearTimer();
    if (this.#catch && this.#catch.timer !== null) this.clock.clear(this.#catch.timer);
    this.#catch = null;
  }

  /** Nothing known of where the user is or has been, as a simulation starts or ends. @param {boolean} on */
  #fresh(on) {
    this.on = on;
    this.fix = null;
    this.activity = 'unknown';
    this.odometer = 0;
    this.stop = null;
    this.gps = 'off';
    this.gpsMessage = '';
    this.shown = true;
    this.online = true;
    this.#tracker.reset();
    this.#fastEnded = this.#voiceLapse = this.#stateAt = null;
    this.#hushed = this.#driveEnding = this.#driveEndOwed = this.#late = false;
    this.#stale = null;
    this.#savedKm = 0;
    this.#kept = this.#odo = null;
    this.#back = false;
    this.#away = null;
    this.#held = [];
    this.#offlineSince = null;
    this.#mem.clear();
    this.#tell();
    this.#tellActivity();
  }

  /**
   * The GPS switch (spec §11.1). Turning it on wakes Shiori once, so the driving-companion
   * skill can set its watches (choice 10).
   * @param {boolean} on
   */
  async setLive(on) {
    const changed = await this.#run(async () => {
      if (on === this.on) return false;
      this.on = on;
      if (!this.#sim) await updateAppSettings(this.ws, { live: { on } }); // a simulation's switch isn't the user's (choice 10)
      if (!on) await this.#stood();
      await logEvent(this.store, this.#scope(), { type: 'state', actor: 'user', data: { live: on ? 'on' : 'off' } }, this.clock.now());
      if (on) {
        this.#stateAt = this.clock.now();
        if (this.shown) this.#gpsStart();
      } else {
        this.#gpsStop();
        this.#tracker.reset();
        this.#fastEnded = this.#voiceLapse = this.#stateAt = null;
        this.#hushed = this.#late = false;
        this.#stale = null;
        this.activity = 'unknown';
        this.fix = null;
        this.stop = null;
        this.gps = 'off';
        this.gpsMessage = '';
        this.#keepRecord(); // no drive to end after a reload
        this.#tellActivity();
      }
      this.#tell();
      await this.#check();
      return true;
    });
    if (changed && on) {
      await this.agent.wake({ kind: 'live', text: /* en */ 'The user turned GPS on: annai now follows where they are, and your location watches run. If they may drive or ride, load the driving-companion skill.' });
    }
  }

  /** A position from a location sensor, a simulation, or the user. @param {any} raw */
  fixed(raw) {
    this.#bg(() => this.#onFix(raw));
  }

  /** The app went off screen, or came back (spec §11.1). @param {boolean} v */
  visible(v) {
    this.#bg(() => this.#onVisible(v));
    if (!v && this.shown) this.#handOver(); // now, not in its turn: the page may be frozen any moment
  }

  /** The connection came or went. @param {boolean} v */
  connected(v) {
    this.#bg(() => this.#onConnected(v));
  }

  /** Where the user says they are, when there is no GPS (spec §17: "a manual place"). @param {{ lat: number, lng: number, name?: string }} p */
  place(p) {
    return this.#run(() => this.#onFix({ lat: p.lat, lng: p.lng, accuracy: 50, source: 'manual' }));
  }

  /** Settles once nothing is left to check. */
  async settled() {
    /** @type {Promise<unknown>} */
    let w;
    do {
      w = this.#work;
      await w;
    } while (w !== this.#work);
  }

  /** Hears when the position, the activity, the GPS or the switch change. @param {() => void} fn @returns {() => void} */
  onChange(fn) {
    this.#changes.add(fn);
    return () => { this.#changes.delete(fn); };
  }

  /**
   * Sets a watch (spec §7.2 watch.set), or throws an Error that says, in plain words, what is wrong.
   * @param {string} scope the conversation's: a trip, or "me" @param {any} i { when, fallback, repeat?, expires? } @param {string} [owner]
   * @returns {Promise<Watch>}
   */
  async setWatch(scope, i, owner = 'shiori') {
    const when = i?.when;
    const type = TYPES.get(when?.type);
    if (!type) throw new Error(/* en */ `when.type must be one of: ${[...TYPES.keys()].join(', ')}.`);
    const wrong = type.validate(when);
    if (wrong) throw new Error(/* en */ `A ${type.type} watch: ${wrong}.`);
    const fallback = typeof i.fallback === 'string' ? i.fallback.trim() : '';
    if (!fallback) throw new Error(/* en */ "Every watch needs a fallback: the words annai shows, and says with voice on, by itself when it fires and you can't be reached.");
    const now = this.clock.now();
    const here = type.type === 'moved' ? this.#moment().fix : null; // a moved watch counts from here
    if (i.expires !== undefined && validate({ type: 'string', format: 'date-time' }, i.expires).length) throw new Error(/* en */ 'expires must be an ISO date-time with an offset, like 2026-11-27T18:00:00-08:00.');
    if (i.expires !== undefined && Date.parse(i.expires) <= now) throw new Error(/* en */ `expires ${i.expires} has already passed.`);
    if (type.type === 'time' && Date.parse(when.at) <= now) throw new Error(/* en */ `${when.at} has already passed. Give a time ahead.`);
    /** @type {Watch} */
    const w = {
      id: newWatchId(), owner, when: { ...when }, repeat: repeats(type.type, i.repeat === true), ...(i.urgent === true ? { urgent: true } : {}),
      fallback: fallback.slice(0, 500), ...(i.expires ? { expires: i.expires } : {}), created: new Date(now).toISOString(),
      ...(type.type === 'moved' ? { setAt: { ...(here ? { lat: round6(here.lat), lng: round6(here.lng) } : {}), km: round3(this.odometer) } } : {}),
    };
    return this.#run(async () => {
      const stored = { ...w, path: watchPath(w.id) };
      const m = this.#moment();
      this.#memFor(type, stored, scope, m); // it starts from where the user is now: set while inside, enter doesn't fire
      await saveWatch(this.ws, scope, w, owner);
      this.#watches.set(scope, [...(this.#watches.get(scope) ?? []).filter((x) => x.id !== w.id), stored]);
      this.#schedule(m);
      this.#tellReminders('prompt');
      return w;
    });
  }

  /** Whether a conversation is archived: it reminds of nothing. @param {string} scope */
  async archived(scope) {
    return scope !== ME && (await this.store.tx(['scopes'], 'readonly', (t) => t.getScope(scope)))?.status === 'archived';
  }

  /** watch_set's result: what was set, and how things stand. @param {Watch} w @param {boolean} [archived] its conversation is */
  watchText(w, archived = false) {
    const type = TYPES.get(w.when.type);
    const parts = [/* en */ `Set ${w.id}: ${describe(type, w)}${w.urgent ? /* en */ ', urgent' : ''}${w.repeat ? /* en */ ', every time' : ''}${w.expires ? `, until ${w.expires}` : ''}.`];
    if (archived) parts.push(/* en */ 'This conversation is archived, so nothing in it reminds, its plan included: this waits until the user taps Unarchive in its Details. Tell them.');
    if (type?.gps && !this.on) parts.push(/* en */ 'GPS is off, so it waits until the user turns it on.');
    const here = this.nowInfo();
    parts.push(/* en */ `Now: ${here.activity}; ${here.place}.`);
    return parts.join(' ');
  }

  /** Her watches of a conversation: as live mode holds them, else (an archived one's, which it lets go of) from their files. @param {string} scope */
  async #hers(scope) {
    return this.#watches.get(scope) ?? (await readWatches(this.ws, scope)).watches;
  }

  /** The watches of a conversation, hers and (for the trip in play) the plan's, as TSV (spec §7.2 watch.list). @param {string} scope */
  async listWatches(scope) {
    await this.settled();
    const rows = [];
    for (const w of await this.#hers(scope)) {
      rows.push([w.id, w.owner, `${describe(TYPES.get(w.when.type), w)}${w.urgent === true ? /* en */ ', urgent' : ''}`, w.repeat ? 'yes' : 'no', w.fallback, w.expires ?? '', this.#lastFired(scope, w.id)]);
    }
    if (scope === (this.#trip ?? ME)) for (const w of this.#plan) rows.push([w.id, 'system', PLAN.describe(w.when), w.repeat ? 'yes' : 'no', w.fallback, '', this.#lastFired(scope, w.id)]);
    return rows.length ? tsv(['id', 'owner', 'when', 'repeat', 'reminder', 'expires', 'last_fired'], rows) : /* en */ 'No watches.';
  }

  /** Cancels one of her watches (spec §7.2 watch.cancel). @param {string} scope @param {string} id @returns {Promise<string>} */
  async cancelWatch(scope, id) {
    if (String(id).startsWith('plan:')) throw new Error(/* en */ `${id} is one of the plan's own reminders: it follows the plan. To move it, change the plan item's time, and its booking's too for a booked flight, train or ride (the booking alone where there is no item). To stop it, remove the plan item. Only a booked flight, train, ferry, bus, coach or taxi is still reminded of from its booking; removing the booking is all that stops that, so if the booking stays, tell them it will still come.`);
    return this.#run(async () => {
      const w = (await this.#hers(scope)).find((x) => x.id === id);
      if (!w) throw new Error(/* en */ `There is no watch ${id} here. watch_list shows them.`);
      await this.#drop(scope, w, 'shiori');
      return /* en */ `Cancelled ${id}.`;
    });
  }

  /**
   * A conversation's next reminder set for a time, for Koe's view (main.js): null for none, undefined where live mode can't say now (not loaded yet, or a simulation).
   * @param {string | null} scope @returns {Promise<Mirrored | null | undefined>}
   */
  async next(scope) {
    const all = await this.reminders();
    return all ? all.find((r) => r.scope === scope && r.due >= this.clock.now()) ?? null : undefined;
  }

  /**
   * What a closed annai can still say through the push relay (spec §11.6, 6b choices 1 and 2): time watches in every conversation, and the "coming up" and "leave soon" of the trip
   * in play and of an open conversation that isn't happening; null until live mode has loaded, and during a simulation.
   * held hears what the plans of the trips in waiting say, by key: of those that wait to be talked in, the ones with copies at the relay.
   * A read that fails rejects.
   * @param {{ waiting: Set<string>, held: (says: Map<string, string>) => void }} [o] @returns {Promise<Mirrored[] | null>}
   */
  reminders(o) {
    return this.#run(async () => {
      if (!this.#loaded || this.#sim) return null;
      await this.#readPlay(); // a trip being opened: its own plan, never the last one's under its name
      const play = this.#trip ?? ME;
      const open = this.agent.target;
      // The open one's plan too: a trip starting tomorrow, opened tonight, must still wake a closed annai. A happening one waits to be talked in: looking fires nothing.
      // The next trip's too, whichever conversation is open: a quick chat the evening before, or a trip ending today, is no reason to miss its first morning.
      /** @type {[string, Watch[], boolean][]} each plan, and whether annai says it itself (the trip in play's) */
      const plans = [[play, this.#plan, true]];
      const others = open && open !== play && this.#rows.has(open) && this.#inPlay(open) && !this.#happening(open) ? [open] : [];
      for (const id of this.#nextTrips()) if (id !== play && !others.includes(id)) others.push(id);
      for (const id of others) {
        const { watches } = await this.#planOf(id);
        await this.#recallPlan(id, watches);
        plans.push([id, watches, false]);
      }
      if (o) {
        // Read at every sync, whichever trip is open: a look can't change a copy, and an edit no sync saw is still found.
        /** @type {Map<string, string>} */
        const says = new Map();
        for (const { id } of (await listTrips(this.store)).active) {
          if (!o.waiting.has(id) || plans.some(([scope]) => scope === id)) continue;
          for (const w of (await this.#planOf(id)).watches) says.set(this.#keyOf(id, w), saysOf(w));
        }
        o.held(says);
      }
      const m = this.#moment();
      // What a catch-up found due while it waits for a fix is annai's to say, made or not yet: the relay's copy of it is called off now, not when the wait
      // ends (its copy would be sent in the wait, with sound). A page killed in the wait fires it again at the next start (#fire).
      const found = new Set((this.#catch?.fired ?? []).map((x) => this.#keyOf(x.scope, x.watch)));
      /** @type {Mirrored[]} */
      const out = [];
      for (const [scope, list] of this.#watches) {
        if (!this.#inPlay(scope)) continue; // a simulation's own trip, outside its run
        for (const w of list) {
          if (w.when.type !== 'time' || TYPES.get('time')?.validate(w.when) || found.has(this.#keyOf(scope, w))) continue;
          const due = Date.parse(w.when.at);
          if (Number.isFinite(due) && !expired(w, due)) out.push({ key: this.#keyOf(scope, w), scope, watch: w.id, due, when: dueWords(w.when.at), text: w.fallback, shown: plainReminder({ watch: w.id, text: w.fallback }), here: true });
        }
      }
      for (const [scope, list, here] of plans) {
        for (const w of list) {
          const event = /** @type {any} */ (w.when).event;
          if ((event !== 'coming-up' && event !== 'leave') || this.spent(scope, w) || found.has(this.#keyOf(scope, w))) continue;
          const due = PLAN.next?.(w.when, m, this.#mem.get(this.#key(scope, w.id)) ?? {});
          const say = /** @type {import('./plan-watches.js').PlanSay} */ (w.say);
          // In the item's zone, as the Plan says its time. A coming-up with a place is a ride's, due a drive ahead: no minutes in its words.
          const shown = event === 'coming-up' && /** @type {any} */ (w.when).place ? planItemWords(say) : plainReminder({ watch: w.id, text: w.fallback, plan: say });
          if (typeof due === 'number' && Number.isFinite(due)) out.push({ key: this.#keyOf(scope, w), scope, watch: w.id, due, when: dueWords(isoInZone(due, /** @type {any} */ (w.when).tz)), text: w.fallback, shown, says: saysOf(w), here, ...(event === 'coming-up' ? { start: forAt(w) ?? undefined, what: planItemWords(say) } : {}) });
        }
      }
      return out.sort((a, b) => a.due - b.due);
    });
  }

  /**
   * The spots of the trip in play whose piece's circle has fired (plan ahead, §3): passed, so no longer "next" on Driving's strip or the
   * conversation's Next line, by their item's path as her tools write it ("/trip/plan/x.json"). From live mode's fired state, which it recalls
   * from the log; none for any other trip, whose plan it doesn't follow. @param {string | null} trip @returns {Set<string>}
   */
  passed(trip) {
    const play = this.#trip;
    if (!trip || trip !== play) return new Set();
    return new Set(this.#plan.filter((w) => w.prepared && /** @type {any} */ (w.when).event === 'near' && this.#fired.has(this.#key(play, w.id))).map((w) => /** @type {{ path: string }} */ (w.prepared).path));
  }

  /** Hears when what reminders() says may have changed, and how much (#tellReminders). @param {(level: 'calm' | 'prompt' | 'urgent') => void} fn @returns {() => void} */
  onReminders(fn) {
    this.#reminderChanges.add(fn);
    return () => { this.#reminderChanges.delete(fn); };
  }

  /** A trip was removed (spec §4.9): its watches, memory and firings leave live mode at once. @param {string} scope */
  forget(scope) {
    return this.#run(async () => {
      this.#watches.delete(scope);
      this.#rows.delete(scope);
      const prefix = `${scope}\n`;
      for (const k of [...this.#mem.keys()]) if (k.startsWith(prefix)) this.#mem.delete(k);
      for (const k of [...this.#fired.keys()]) if (k.startsWith(prefix)) this.#fired.delete(k);
      if (scope === this.#trip) await this.#loadPlan(null); // nothing more goes into it
      await this.#check();
      this.#tellReminders('urgent');
    });
  }

  /**
   * A trip was archived or unarchived: an archived trip's watches and plan remind of nothing, so they
   * leave live mode, and the push relay, at once; an unarchived one's come back.
   */
  tripsChanged() {
    return this.#run(async () => {
      this.#behind = true;
      await this.#check();
      this.#tellReminders('urgent');
    });
  }

  /**
   * The service worker says something happened while annai is on screen: its news is read in live
   * mode's own queue, after any catch-up that read it first, so a tap is told once (spec §11.6): opened
   * notifications become a catch-up wake now, or join the one running.
   * @returns {Promise<string[]>} the keys of shown notifications for reminders annai had already said on screen, for the page to close (6b choice 3)
   */
  newsArrived() {
    return this.#run(async () => {
      const doubles = await this.#hear(await this.#readNews());
      if (!this.#catch) await this.#deliverOpened();
      return doubles;
    });
  }

  /** The now block's place and activity (spec §6.3). Nothing is sent anywhere to name a place (choice 14). */
  nowInfo() {
    if (!this.on) return { place: /* en */ 'unknown (GPS is off, so annai has none)', activity: /* en */ 'unknown (GPS is off)' };
    const activity = this.#activityText();
    const f = this.fix;
    if (!f) {
      const why = this.gps === 'denied' ? /* en */ 'location permission is off' : this.gps === 'unavailable' ? /* en */ 'no GPS signal' : /* en */ 'waiting for GPS';
      return { place: `unknown (${why})`, activity };
    }
    const near = this.near(f);
    const age = this.clock.now() - f.at;
    const how = [`±${Math.round(f.accuracy)} m`, f.source === 'manual' ? /* en */ 'set by the user' : age >= 2 * MIN ? /* en */ `${Math.round(age / MIN)} min ago` : ''].filter(Boolean).join(', ');
    return { place: `${near ? `near ${near.name} (${kmText(near.m)})` : /* en */ 'no plan place nearby'} · ${f.lat.toFixed(5)}, ${f.lng.toFixed(5)} (${how})`, activity };
  }

  /** The nearest named place within reach of p: the plan's, or a namer's. @param {{ lat: number, lng: number }} p */
  near(p, within = NEAR_M) {
    /** @type {{ name: string, m: number } | null} */
    let best = null;
    for (const q of this.#places) {
      const d = meters(p, q);
      if (d <= within && (!best || d < best.m)) best = { name: q.name, m: d };
    }
    for (const n of this.namers) {
      try {
        const r = n(p);
        if (r && r.m <= within && (!best || r.m < best.m)) best = r;
      } catch {
        // a namer that fails names nothing
      }
    }
    return best;
  }

  /** @returns {string} */
  #activityText() {
    const a = this.activity === 'moving-fast' ? /* en */ 'moving fast' : this.activity;
    const v = this.#tracker.speed;
    if (v === null || (this.activity !== 'walking' && this.activity !== 'moving-fast')) return a;
    const kmh = Math.round(v * 3.6);
    // Under walking the hold is said, or "moving fast, about 0 km/h" reads as stuck.
    if (this.activity === 'moving-fast' && v < WALK_BELOW) return /* en */ `${a}, slowed to about ${kmh} km/h (moving fast is held through a stop of under ${LEAVE_FAST_MS / 1000} s)`;
    return /* en */ `${a}, about ${kmh} km/h`;
  }

  /** The conversation open now: the trip's, or "me". */
  #scope() {
    return this.agent.target ?? ME;
  }

  /**
   * The trips that start next, after today: the soonest start, ties all. None while a trip happening now lasts into that day: it stays in play
   * there, and only the trip in play reminds. Never a simulation's.
   */
  #nextTrips() {
    const now = this.clock.now();
    const zone = this.timeZone();
    const rows = [...this.#rows].filter(([id]) => !this.#still.has(id));
    const ahead = rows.filter(([, r]) => phaseOf(r, now, zone) === 'future');
    const first = ahead.reduce((m, [, r]) => (m === null || String(r.start) < m ? String(r.start) : m), /** @type {string | null} */ (null));
    if (first === null || rows.some(([, r]) => phaseOf(r, now, zone) === 'happening' && String(r.end ?? r.start) >= first)) return [];
    return ahead.filter(([, r]) => r.start === first).map(([id]) => id);
  }

  /** Whether a trip's dates hold today; a simulation's never do. @param {string} id */
  #happening(id) {
    return !this.#still.has(id) && phaseOf(this.#rows.get(id), this.clock.now(), this.timeZone()) === 'happening';
  }

  /**
   * The trip in play: a simulation's during its run; else the happening trip last talked in (looking at one moves nothing); else the open conversation, unless it is the unused draft.
   * A simulation's trip is never the happening one, but open it is play; #inPlay keeps its plan quiet outside its run.
   * @returns {string | null}
   */
  #play() {
    if (this.#sim) return this.#sim.trip;
    const [best] = [...this.#rows].filter(([id]) => this.#happening(id)).sort(lastTalked);
    return best?.[0] ?? (this.agent.target === this.#draft ? null : this.agent.target);
  }

  /** @param {string} scope @param {string} id */
  #key(scope, id) {
    return `${scope}\n${id}`;
  }

  /** @param {string} scope @param {string} id */
  #lastFired(scope, id) {
    const f = this.#fired.get(this.#key(scope, id));
    return f ? isoInZone(f.at, this.timeZone()) : '';
  }

  /** Runs one piece of work after the others; its result, or its error, is the caller's. @template T @param {() => Promise<T>} fn @returns {Promise<T>} */
  #run(fn) {
    const job = this.#work.then(fn);
    this.#work = job.catch(() => {}); // the caller hears of its own error; the work after it goes on
    return job;
  }

  /** Work nobody waits for (a sensor's news): an error is told (#fail). @param {() => Promise<unknown>} fn */
  #bg(fn) {
    this.#run(fn).catch((e) => this.#fail(e));
  }

  /** Whether this problem is new, whatever its numbers say ("12 bytes left", a seq). @param {unknown} e */
  #isNew(e) {
    const key = `${/** @type {any} */ (e)?.name}: ${thrownWords(e).replace(/\d+/g, '#')}`;
    if (this.#told.has(key)) return false;
    if (this.#told.size >= 50) this.#told.clear();
    this.#told.add(key);
    return true;
  }

  /** A read failed and is tried again by itself: the Trace has it, once a kind, and no card. @param {unknown} e */
  #missed(e) {
    if (!this.#isNew(e)) return;
    const at = this.clock.now();
    // What failed may be the writing too: the line waits until it can be written, on the real clock (a simulation's stops when it ends).
    const write = () => logEvent(this.store, SYS_DEVICE, { type: 'error', actor: 'system', data: { kind: 'read', message: thrownWords(e) } }, at).catch(() => (this.#sim?.clock ?? this.clock).set(write, RECHECK_MS));
    write();
  }

  /** Live mode's own work failed: told once for each problem, so a card says so (spec §17 rule 4), and it goes on. @param {unknown} e */
  #fail(e) {
    if (!this.#isNew(e)) return;
    console.warn(/* en */ 'live mode: a check failed', e);
    try {
      this.problem(e);
    } catch {
      // whoever is told can't stop live mode
    }
  }

  #tell() {
    for (const fn of this.#changes) {
      try {
        fn();
      } catch (e) {
        console.warn(/* en */ 'a live mode listener failed', e);
      }
    }
  }

  #tellActivity() {
    for (const fn of this.#activityChanges) {
      try {
        fn();
      } catch (e) {
        console.warn(/* en */ 'an activity listener failed', e);
      }
    }
  }

  /**
   * Tells what may have changed in reminders(): calm, times may have moved; prompt, a reminder came or
   * changed; urgent, one went (said, cancelled, its trip removed). @param {'calm' | 'prompt' | 'urgent'} level
   */
  #tellReminders(level) {
    for (const fn of this.#reminderChanges) {
      try {
        fn(level);
      } catch (e) {
        console.warn(/* en */ 'a reminders listener failed', e);
      }
    }
  }

  /** A reminder's name at the relay: its conversation, its watch, and for the plan's, the item's time. @param {string} scope @param {Watch} w */
  #keyOf(scope, w) {
    return named(scope, w.id, forAt(w));
  }

  /** The service worker's news, never failing. @returns {Promise<PushNews[]>} */
  async #readNews() {
    try {
      const list = await this.news();
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  /**
   * Takes in the service worker's news: shown ones are told with the firing they were for, opened
   * ones wait for a wake. A removed trip's, and annai's own test notifications, are dropped.
   * @param {PushNews[]} list @returns {Promise<string[]>} the doubles
   */
  async #hear(list) {
    // The phone's own notifications keep real time, whatever clock a simulation runs on.
    const now = (this.#sim?.clock ?? this.clock).now();
    const zone = this.#sim?.timeZone ?? this.timeZone;
    for (const [k, n] of this.#notified) if (now - n.t > 86_400_000) this.#notified.delete(k);
    /** @type {string[]} */
    const doubles = [];
    // Each trip's plan read once for the opened reminders of this batch.
    /** @type {Map<string, Promise<Watch[]>>} */
    const plans = new Map();
    const watchesOf = (/** @type {string} */ scope) => {
      if (!plans.has(scope)) plans.set(scope, this.#planOf(scope).then((p) => p.watches, () => []));
      return /** @type {Promise<Watch[]>} */ (plans.get(scope));
    };
    for (const n of Array.isArray(list) ? list : []) {
      if (!n || typeof n !== 'object' || n.test || typeof n.key !== 'string' || typeof n.scope !== 'string' || !n.scope) continue;
      if (n.kind !== 'shown' && n.kind !== 'opened') continue;
      if (!(await this.#exists(n.scope))) continue;
      const t = typeof n.t === 'number' && Number.isFinite(n.t) ? n.t : now;
      if (n.kind === 'shown') {
        // stale: no longer waiting at the relay (given, caught up or called off): it came quietly as a double, and doesn't count as reaching the user.
        if (!n.stale) this.#notified.set(n.key, { t, ...(typeof n.at === 'number' ? { at: n.at } : {}) });
        else doubles.push(n.key);
      } else {
        // A plan reminder's notification is in the screens' words: Shiori is quoted its English, from its own trip's plan (two trips can share a plan
        // watch's id), while it is still planned there. Anyone else's is quoted as the phone showed it. With no words, none are quoted: an id tells her nothing.
        const plan = planned({ watch: n.watch });
        const words = (plan ? (await watchesOf(n.scope)).find((w) => w.id === n.watch)?.fallback ?? '' : String(n.body ?? '')).trim().slice(0, 300);
        this.#openedNews.push({ scope: n.scope, text: /* en */ `The user opened ${words ? `the reminder ${quote(words)}` : 'a reminder'} from its notification at ${timeIn(t, zone())}.` });
      }
      await logEvent(this.store, n.scope, { type: n.kind === 'shown' ? 'push.shown' : 'push.opened', actor: 'system', data: { key: n.key, watch: String(n.watch ?? ''), at: t } }, now);
    }
    return doubles;
  }

  /** Opened notifications with no catch-up running: a catch-up wake of their own, in each one's conversation. */
  async #deliverOpened() {
    /** @type {Map<string, string[]>} */
    const by = new Map();
    for (const o of this.#openedNews.splice(0)) by.set(o.scope, [...(by.get(o.scope) ?? []), o.text]);
    for (const [scope, lines] of by) {
      const text = /* en */ `Catch-up: ${lines.join(' ').replace(/^The user/, /* en */ 'the user')}`;
      await this.agent.wake({ kind: 'catch-up', text, ...(scope === this.#scope() ? {} : { scope }) });
    }
  }

  /** Starts the visibility and connectivity sensors once each, and the location ones while live and on screen. */
  #sensors() {
    for (const { pluginId, item: s } of this.registry.entries('sensor')) {
      if (this.#sensorsOn.has(s) || (s?.kind !== 'visibility' && s?.kind !== 'connectivity') || typeof s.start !== 'function') continue;
      this.#sensorsOn.add(s);
      try {
        const off = s.start((/** @type {any} */ v) => {
          if (!this.#heeds(pluginId)) return;
          if (this.#starting) this.#first(s.kind, Boolean(v));
          else if (s.kind === 'visibility') this.visible(Boolean(v));
          else this.connected(Boolean(v));
        });
        if (typeof off === 'function') this.#offs.push(off);
      } catch (e) {
        console.warn(/* en */ 'a sensor did not start', e);
      }
    }
    if (this.on && this.shown) this.#gpsStart();
  }

  /**
   * What a sensor says as annai starts is so at once, before the start's catch-up: started off screen,
   * nothing is said on screen (its firings aren't marked said); started offline, annai says the reminders itself.
   * @param {'visibility' | 'connectivity'} kind @param {boolean} v
   */
  #first(kind, v) {
    if (kind === 'visibility') {
      this.shown = v;
      if (!v) this.#away = { since: this.clock.now(), from: this.fix };
    } else if (v !== this.online) {
      this.online = v;
      this.#offlineSince = v ? null : this.clock.now();
    }
  }

  /** While a simulation runs, only its sensors are heard (choice 10). @param {string} pluginId */
  #heeds(pluginId) {
    return !this.#sim || pluginId === SIMULATION;
  }

  /**
   * Whether live mode looks at a conversation's watches and plan, and records the road into it: during a
   * simulation only its own trip (the user's watches wait for the real clock); otherwise any but a
   * simulation's trip, which keeps what its run did.
   * @param {string} scope
   */
  #inPlay(scope) {
    return this.#sim ? scope === this.#sim.trip : !this.#still.has(scope);
  }

  /** A simulation runs, and the open trip isn't its own: nothing of it may go there (choice 10). */
  #elsewhere() {
    return this.#sim !== null && this.agent.target !== this.#sim.trip;
  }

  #gpsStart() {
    for (const { pluginId, item: s } of this.registry.entries('sensor')) {
      if (s?.kind !== 'location' || this.#gpsOn.has(s) || typeof s.start !== 'function' || !this.#heeds(pluginId)) continue;
      if (this.gps !== 'ok') this.gps = 'waiting';
      try {
        const off = s.start((/** @type {any} */ x) => {
          if (!this.#heeds(pluginId)) return;
          if (x && typeof x === 'object' && 'error' in x) this.#bg(async () => this.#gpsFailed(x));
          else this.fixed(x);
        });
        this.#gpsOn.set(s, typeof off === 'function' ? off : () => {});
      } catch (e) {
        this.#gpsFailed({ error: 'unavailable', message: thrownWords(e) });
      }
    }
  }

  #gpsStop() {
    for (const off of this.#gpsOn.values()) {
      try {
        off();
      } catch {
        // already stopped
      }
    }
    this.#gpsOn.clear();
  }

  /** @param {{ error: string, message?: string }} x */
  #gpsFailed(x) {
    this.gps = x.error === 'denied' ? 'denied' : 'unavailable';
    this.gpsMessage = String(x.message ?? '');
    this.#tell();
  }

  /** @param {any} raw */
  async #onFix(raw) {
    if (!this.on || !this.shown || this.#elsewhere()) return;
    const fix = fixOf(raw, this.clock.now());
    if (!fix) return;
    await this.#follow();
    /** @type {Moment['change']} */
    let change = null;
    if (fix.source !== 'manual') {
      this.gps = 'ok';
      const unsure = this.#tracker.unsure;
      const heldEnd = this.#tracker.heldEnd;
      const c = this.#tracker.feed(fix);
      const fast = (this.#tracker.speed ?? 0) >= FAST_FROM;
      if (c) {
        change = this.#heard(c);
        this.activity = c.to;
        await this.#log(this.#changeData(c));
      } else if (this.#stale && fast) { // the same drive, or by the way one that ended unseen: nothing is heard
        this.#stale = this.#tracker.activity === 'unknown' ? 'told' : null; // unseen: its voice-off stays until a change
        this.activity = this.#tracker.activity;
        this.#tellActivity();
      }
      const decided = unsure && !this.#tracker.unsure; // a gap decided: the record is fresh again
      if (decided && this.#tracker.activity !== 'moving-fast' && this.#tracker.activity !== 'unknown' && this.#voiceLapse === null) this.#hushed = false; // past a bound's end, stopped
      if (decided || heldEnd !== this.#tracker.heldEnd) this.#keepRecord(); // a date the record kept past its hold would lose a reminder at the real stop
      // A late end dies if she is driving: the tracker's speed, else the way from the record's place; with neither, the next good fix says.
      if (this.#late && fix.accuracy <= 100) {
        const speed = this.#tracker.speed ?? (this.#odo ? waySpeed(this.#odo, fix) : null);
        if (speed !== null) {
          this.#late = false;
          if (speed >= FAST_FROM) this.#voiceLapse = null;
        }
      }
    }
    if (!this.stop || meters(this.stop, fix) > Math.max(STOP_M, fix.accuracy)) this.stop = { lat: fix.lat, lng: fix.lng, since: fix.at };
    const moving = this.activity === 'walking' || this.activity === 'moving-fast';
    // Not moving (and the GPS says no speed): GPS jitter at a stop is no movement, so a point is kept
    // only once the user is truly elsewhere, beyond the stop's own 100 m (spec §4.5's "after moving").
    const goes = moving || (fix.speed ?? 0) >= STILL_BELOW;
    const good = fix.accuracy <= 100;
    if (goes ? keep(this.#kept, fix, moving) : !this.#kept || meters(this.#kept, fix) >= Math.max(STOP_M, 2 * fix.accuracy)) {
      if (this.#kept && this.#near && this.#near - this.#kept.at >= KEEP_MS) await this.#stood(); // they move on, a minute or more after the log last had them there
      this.#kept = fix;
      this.#near = null;
      // A point that can't be written is told and isn't kept (#stood speaks of the log's last), and the checks go on (reminders don't wait for the log).
      if (this.#trip && this.#inPlay(this.#trip)) await logEvent(this.store, this.#trip, { type: 'location', actor: 'system', data: pointData(fix) }, fix.at).catch((e) => { this.#kept = null; this.#fail(e); });
    } else if (good) {
      this.#near = fix.at;
      if (this.#kept && fix.at - this.#kept.at >= FRESH_MS) await this.#stood(); // so old, the last word of where they are no longer says it
    }
    // The odometer counts only while moving, so GPS jitter at a stop adds nothing (choice 13); walking, only steps longer than twice the accuracy.
    // The first good fix after annai was away counts the way since then at once, whenever it comes (spec §11.4), not as a jump when the user next moves.
    const back = this.#back && good;
    if (good) this.#back = false;
    if (fix.source === 'manual') this.#odo = null; // a place the user gives is a jump, not a way
    else if (good) {
      if (!this.#odo) this.#odo = fix;
      else if ((moving || back) && meters(this.#odo, fix) >= (back ? Math.max(STOP_M, 2 * fix.accuracy) : Math.max(KEEP_M, (this.activity === 'walking' ? 2 : 1) * fix.accuracy))) {
        this.odometer += meters(this.#odo, fix) / 1000;
        this.#odo = fix;
        if (this.odometer - this.#savedKm >= SAVE_KM) await this.#log();
      }
    }
    const lost = !this.fix || !fresh(this.fix, fix.at); // annai didn't know where they were: a time inside starts over (plan-watches.js CHECK.arrived)
    this.fix = fix;
    if (change) this.#tellActivity();
    this.#tell();
    await this.#check({ newFix: true, change, lost });
    if (this.#catch) await this.#endCatchUp(); // the first fix after coming back: the catch-up is complete
  }

  /**
   * Into the trip in play: they were still where its last location point has them, seen there at the entry's own time, the last good fix's (spec §4.5).
   * Written every ten minutes at one place, as they move on, and as GPS stops, when a fix found them there since the log's last word of it: so the log says
   * how long they stayed, and an hour between two words of one place says annai wasn't looking.
   */
  async #stood() {
    const [kept, at] = [this.#kept, this.#near];
    if (!kept || at === null) return;
    this.#kept = { ...kept, at };
    this.#near = null;
    if (this.#trip && this.#inPlay(this.#trip)) await logEvent(this.store, this.#trip, { type: 'stood', actor: 'system', data: {} }, at).catch((e) => this.#fail(e));
  }

  /** @param {boolean} v */
  async #onVisible(v) {
    if (v === this.shown) return;
    this.shown = v;
    if (!v) {
      // Off screen nothing is evaluated (spec §11.1, choice 15); catch-up covers the gap.
      this.#away = { since: this.clock.now(), from: this.fix };
      this.#gpsStop();
      this.#clearTimer();
      this.#handOver(); // what a look still under way as the page went has made or found
      if (this.#catch) await this.#endCatchUp();
      if (this.on) { // the page may not come back
        await this.#log(this.#tracker.beat(this.clock.now()));
        await this.#stood();
      }
      this.#tell();
      return;
    }
    const away = this.#away ?? { since: this.clock.now(), from: this.fix };
    this.#away = null;
    this.#tracker.heard(this.clock.now(), away.since); // time off screen isn't a quiet GPS
    if (this.on) this.#gpsStart();
    this.#tell();
    await this.#catchUp({ ...away, how: 'shown' });
  }

  /** @param {boolean} v */
  async #onConnected(v) {
    if (v === this.online) return;
    this.online = v;
    if (!v) this.#offlineSince = this.clock.now();
    this.#tell();
    if (!v) return;
    const since = this.#offlineSince ?? this.clock.now();
    this.#offlineSince = null;
    const held = this.#held.splice(0);
    /** @type {Map<string, string[]>} */
    const by = new Map();
    for (const h of held) by.set(h.scope, [...(by.get(h.scope) ?? []), h.text]);
    for (const [scope, texts] of by) {
      const text = /* en */ `While there was no connection (for ${span(this.clock.now() - since)}, since ${timeIn(since, this.timeZone())}), these came, and annai gave their reminders by itself as cards (on screen, or kept in the chat while annai was out of view): ${texts.join(' ')}`;
      await this.agent.wake({ kind: 'trigger', text, fallbacks: [], ...(scope === this.#scope() ? {} : { scope }) });
    }
  }

  /**
   * When annai last ran, by the newest time in the open conversation's log and the play's, and the last point kept in the play (spec §11.4, after a restart).
   */
  async #lastSeen() {
    const trip = this.#trip;
    const last = (/** @type {string} */ scope, types = {}) => this.store.tx(['events'], 'readonly', (t) => t.listEvents(scope, { ...types, reverse: true, limit: 1 }));
    // A `stood` is stamped when the last fix came, which may be before the line written before it: so the last of the other lines is read beside the last `stood`.
    const both = async (/** @type {string} */ scope) => [...await last(scope, { notTypes: ['stood'] }), ...await last(scope, { types: ['stood'] })];
    const seen = [...await both(this.#scope()), ...await both(trip ?? ME)].map((e) => e.ts);
    // Where they were, never where a file's maker was.
    const [point] = trip ? await this.store.tx(['events'], 'readonly', async (t) => t.listEvents(trip, { types: ['location'], reverse: true, limit: 1, after: await fileEnd(t, trip) })) : [];
    const from = point ? fixOf({ ...point.data, at: point.ts }, point.ts) : null;
    if (from) this.#kept = from;
    return { since: seen.length ? Math.max(...seen) : null, from };
  }

  /**
   * Catch-up (spec §11.4). First, from where the user was when annai went away, what the clock made
   * due fires late; then, with the first fix (or after FIX_WAIT_MS without one), arriving and
   * leaving are inferred from there against here. Everything goes into one catch-up wake.
   * @param {{ how: 'start' | 'shown', since: number | null, from: Fix | null }} gap
   */
  async #catchUp(gap) {
    if (this.#catch) await this.#endCatchUp();
    const c = { ...gap, fired: /** @type {Fired[]} */ ([]), timer: /** @type {any} */ (null) };
    this.#catch = c;
    if (this.#late) this.#dueBy = this.clock.now() + FIX_WAIT_MS;
    this.#back = true;
    // What the phone's notifications did meanwhile, before the firings that may be theirs (spec §11.6).
    const doubles = await this.#hear(await this.#readNews()).catch((e) => { this.#fail(e); return []; });
    if (doubles.length) this.close(doubles);
    this.#closeGiven();
    await this.#check({ past: true });
    if (this.on && this.shown && this.#gpsOn.size && this.gps !== 'denied') {
      c.timer = this.clock.set(() => {
        this.#bg(async () => {
          if (this.#catch === c) await this.#endCatchUp();
        });
      }, FIX_WAIT_MS);
    } else {
      await this.#endCatchUp();
    }
  }

  async #endCatchUp() {
    const c = this.#catch;
    if (!c) return;
    await this.#handing; // what the phone has taken counts as shown (#shownFor)
    this.#catch = null;
    if (c.timer !== null) this.clock.clear(c.timer);
    const opened = this.#openedNews.splice(0);
    // A piece, or an item's end, is made only with the page in view: a catch-up that ends with the page away leaves those it collected unmade, for the next
    // look. Read here, as the page-away caller sets `shown` first.
    const collected = this.shown ? c.fired : c.fired.filter((x) => !onScreen(x.watch));
    const made = await this.#made(collected, this.clock.now(), true); // made as they are delivered (#fire)
    if (made.length) this.#tellReminders('urgent'); // the relay's copies of them are called off now, as when a look makes them at once (the screens hear it again below, once their entries are written)
    // An item's leave reminder is left out when the same catch-up fires its arrival: the traveller got there while annai was away, and
    // "Leave soon" beside "Nepenthe: Lunch at Nepenthe." was of no use. It fired and is logged, so it doesn't come again.
    const item = (/** @type {Fired} */ x, /** @type {string} */ event) => (x.watch.when.type === 'plan' && /** @type {any} */ (x.watch.when).event === event ? `${x.scope}\n${/** @type {any} */ (x.watch.when).item}` : null);
    // Of what the catch-up collected, not of what it made: an arrival whose piece was left unmade (the page went away) was still reached.
    const arrived = new Set(c.fired.map((x) => item(x, 'arrived')).filter(Boolean));
    const fired = made.filter((x) => !arrived.has(item(x, 'leave')));
    if (fired.length || opened.length) await this.#deliver(fired, 'catch-up', this.#catchUpHeader(c), opened);
    // The Itinerary reads the heard set on this signal, and a said piece's entry is written by #deliver: told once more, it sees them (as after a look, which tells at its end). A late piece is made and logged, not said, and has no entry: the tell is harmless for it.
    if (fired.some((x) => x.watch.prepared)) this.#tellReminders('urgent');
  }

  /** "Catch-up: annai was off screen for 47 min (since 15:18), and the user moved 17.0 km from near … to near …." @param {{ how: 'start' | 'shown', since: number | null, from: Fix | null }} c */
  #catchUpHeader(c) {
    const now = this.clock.now();
    const was = c.how === 'start' ? 'closed' : /* en */ 'off screen';
    const head = c.since === null ? /* en */ 'Catch-up: annai has just started' : /* en */ `Catch-up: annai was ${was} for ${span(now - c.since)} (since ${timeIn(c.since, this.timeZone())})`;
    const moved = c.from && this.fix && this.fix !== c.from ? meters(c.from, this.fix) : 0;
    if (moved < 500 || !c.from || !this.fix) return `${head}.`;
    const a = this.near(c.from);
    const b = this.near(this.fix);
    return /* en */ `${head}, and the user moved ${kmText(moved)}${a ? /* en */ ` from near ${a.name}` : ''}${b ? /* en */ ` to near ${b.name}` : ''}.`;
  }

  /** A watch, the plan or a trip's dates changed on disk. @param {{ scope: string, path: string }} c */
  #changed(c) {
    if (WATCH_FILE.test(c.path)) {
      this.#reread(async () => {
        await this.#loadScope(c.scope);
        this.#prune();
      });
    } else if (c.path === '/trip.json') {
      this.#reread(async () => {
        await this.#loadRows();
        await this.#loadScope(c.scope);
        if (c.scope === this.#trip) await this.#loadPlan(c.scope);
      });
    } else if (PLAN_FILE.test(c.path) || BOOKING_FILE.test(c.path)) {
      // In the queue: #trip moves only when a load ends, and that load may have read past this file.
      this.#reread(async () => { if (c.scope === this.#trip) await this.#loadPlan(c.scope); });
    }
  }

  /** What changed is read again, then looked at; a read that fails is owed. @param {() => Promise<unknown>} read */
  #reread(read) {
    this.#bg(async () => {
      await read().catch((e) => { this.#behind = true; this.#missed(e); });
      await this.#check();
      this.#tellReminders('prompt');
    });
  }

  /** A read is owed: Live is behind, or holds another trip's plan. */
  #owed() {
    return this.#behind || this.#play() !== this.#trip;
  }

  /** Another trip came into play, or a read is owed. A read that fails rejects with nothing changed; the next call tries again. */
  async #readPlay() {
    if (this.#behind) await this.#loadAll();
    if (this.#owed()) await this.#loadPlan(this.#play());
    this.#behind = false;
  }

  /** #readPlay, for those who go on with what Live has. */
  #follow() {
    return this.#readPlay().catch((e) => this.#missed(e));
  }

  /** What #play chooses from may have changed: the rows read again, and whatever came with it looked at. */
  #rowsMoved() {
    this.#reread(() => this.#loadRows());
  }

  /** Whether a trip is a simulation's, from its trip.json as read. @param {string} scope @param {any} info */
  #setStill(scope, info) {
    if (info?.simulation === true) this.#still.add(scope);
    else this.#still.delete(scope);
  }

  /** The active trips as #play chooses among them, in one read of the records. */
  async #loadRows() {
    const { active, draft } = await listTrips(this.store);
    this.#rows = new Map(active.map((s) => [s.id, { ...tripMirror(s), talked: s.talked ?? null }]));
    this.#draft = draft;
    return active;
  }

  /**
   * Every conversation's watches, what has fired, and the trips' rows. One read says which conversations hold watch files: only those, me and the
   * dated trips (whose plans remind) are read, so hundreds of chats cost no more than the trips with watches.
   */
  async #loadAll() {
    const active = await this.#loadRows();
    const watched = new Set(await this.store.tx(['files'], 'readonly', async (t) => {
      /** @type {string[]} */
      const out = [];
      for (const s of active) if ((await t.listFiles(s.id, WATCH_DIR)).length) out.push(s.id);
      return out;
    }));
    const scopes = new Set([ME, ...active.filter((s) => watched.has(s.id) || s.start).map((s) => s.id)]);
    for (const scope of scopes) {
      await this.#loadScope(scope);
    }
    for (const scope of this.#watches.keys()) if (!scopes.has(scope)) this.#watches.delete(scope);
  }

  /** A plan item removed and made again remembers what it fired, as the log does, and as annai's next start reads it. @param {string} scope @param {Watch[]} watches */
  async #recallPlan(scope, watches) {
    const ids = new Set(watches.map((w) => w.id).filter((id) => !this.#fired.has(this.#key(scope, id))));
    if (ids.size) await this.#recall(scope, ids);
  }

  /**
   * Each watch's last firing in a conversation, from its log, and the last notification the phone showed of it (#hear): a page can die between reading that and
   * making the reminder. Only those of ids, when given. @param {string} scope @param {Set<string>} [ids]
   */
  async #recall(scope, ids) {
    for (const e of await this.store.tx(['events'], 'readonly', async (t) => t.listEvents(scope, { types: ['trigger.fired', 'push.shown'], after: await fileEnd(t, scope) }))) {
      const id = e.data?.watch;
      if (typeof id !== 'string' || (ids && !ids.has(id))) continue;
      if (e.type === 'push.shown') this.#notified.set(e.data.key, { t: e.data.at });
      else this.#fired.set(this.#key(scope, id), { at: e.ts, place: e.data?.place ?? null, ...(typeof e.data?.for === 'number' ? { for: e.data.for } : {}), ...(Number.isFinite(e.data?.km) ? { km: e.data.km } : {}) });
    }
  }

  /** @param {string} scope */
  async #loadScope(scope) {
    const owed = this.#behind;
    if (owed) await this.#recall(scope); // first: a watch is never looked at without its firings
    // A simulation's trip: its watches are its run's alone.
    const info = scope === ME ? null : await this.ws.readJSON(scope, '/trip.json').catch(notJSON);
    this.#setStill(scope, info);
    // An archived trip's, which a change to its watch file brings here too, wait until it is unarchived.
    if ((await this.archived(scope)) || (this.#still.has(scope) && this.#sim?.trip !== scope)) {
      this.#watches.delete(scope);
      return;
    }
    const { watches } = await readWatches(this.ws, scope);
    // One written back under its old id (a restored file, an Undo) after its firing was dropped goes on from it, as a plan item made again does.
    if (watches.length && !owed) await this.#recallPlan(scope, watches);
    if (watches.length) this.#watches.set(scope, watches);
    else this.#watches.delete(scope);
  }

  /** A trip and its plan come into play together: a read that fails rejects with nothing changed. @param {string | null | undefined} trip */
  async #loadPlan(trip) {
    if (trip) this.#setStill(trip, await this.ws.readJSON(trip, '/trip.json').catch(notJSON));
    // A simulation's plan reminds only during its run. An archived trip reminds of nothing: its watches aren't loaded (#loadAll).
    const reminds = trip && this.#inPlay(trip) && !(await this.archived(trip));
    const { places, watches } = reminds ? await this.#planOf(trip) : { places: [], watches: [] };
    if (reminds) await this.#recallPlan(trip, watches);
    // The plan before this one, when it is the same trip's: its watches' places, read below.
    const was = new Map(trip === this.#trip ? this.#plan.map((w) => [w.id, w.when.place]) : []);
    if (trip !== this.#trip) this.#kept = this.stop = null;
    this.#trip = trip;
    this.#plan = watches;
    this.#places = places;
    // A one-time plan watch's memory (an arrival's time inside) is for its place: a place changes, and a spent arrival comes back, only here, where the
    // checks that skip a spent watch can't clear it (plan ahead, part 3, §3.3). So it starts over when the watch's place isn't the one it had in the
    // plan before (samePlace), or the watch is new, or the trip in play changed (another trip, by a conversation, or the trip's dates ending and
    // something else taking the play); a change elsewhere in the plan keeps it, so a walk-in arrival comes on time. A move of the item's time keeps it too: the count holds
    // nothing of the item's time, and CHECK.arrived reads the window as it reads the count. The stop is the traveller's own (m.stop) and carries
    // over a plan change within one trip; linger repeats and keeps where it first found them.
    if (reminds) {
      for (const w of watches) if (!w.repeat && !(was.has(w.id) && samePlace(was.get(w.id), w.when.place))) this.#mem.delete(this.#key(trip, w.id));
      this.#prune();
    }
  }

  /** A trip's plan as it stands (planOf), in the device's zone as Live has it; a read that fails rejects. @param {string} trip */
  async #planOf(trip) {
    const plan = await planOf(this.ws, trip, this.timeZone());
    if (plan.odd) this.#fail(plan.odd); // said, and no other trip's reminders wait for it
    return plan;
  }

  /** Forgets the memories and firings of watches that are gone: hers that fired or were cancelled, plan items no longer planned, other trips' plans. */
  #prune() {
    const keep = new Set(this.#plan.map((w) => this.#key(this.#trip ?? ME, w.id)));
    for (const [scope, list] of this.#watches) for (const w of list) keep.add(this.#key(scope, w.id));
    for (const map of [this.#mem, this.#fired]) for (const k of [...map.keys()]) if (!keep.has(k)) map.delete(k);
  }

  /** The moment checks see. @param {{ newFix?: boolean, change?: Moment['change'], past?: boolean, lost?: boolean }} [o] @returns {Moment} */
  #moment(o = {}) {
    const now = this.clock.now();
    const c = this.#catch;
    // A catch-up's first look sees where the user was when annai went away (spec §11.4).
    const past = Boolean(o.past) && c !== null;
    const f = past && c ? c.from : this.fix;
    const fix = this.on && f && (past || fresh(f, now)) ? f : null;
    const play = this.#trip ?? ME;
    return {
      now, fix, newFix: !past && Boolean(o.newFix) && Boolean(fix), lost: Boolean(o.lost), past, live: this.on, activity: this.on ? this.activity : 'unknown', change: o.change ?? null,
      odometer: this.odometer, stop: this.on && !past ? this.stop : null, gap: c ? { since: c.since, from: c.from } : null, fastEnded: this.#fastEnded, near: (p) => this.near(p),
      fired: (id, place) => madeAt(this.#fired.get(this.#key(play, id)), place),
    };
  }

  /** The watch's memory, made the first time it is seen (spec §11.3: it starts from now). @param {TriggerType} type @param {Watch} w @param {string} scope @param {Moment} m */
  #memFor(type, w, scope, m) {
    const key = this.#key(scope, w.id);
    let mem = this.#mem.get(key);
    // A place watch (enter, leave, dwell) counts in its circle, its point and radius as read (200 m when none is written), which its id outlives:
    // rewritten with another (an edit, an Undo), it counts again from where the user is then. Its words, name and minutes keep the count. The plan's
    // watches and the types with no circle keep theirs by id.
    const circle = TRIGGERS.includes(type) ? circleOf(w.when) : '';
    if (mem && (!circle || mem.circle === circle)) return mem;
    const last = this.#fired.get(key);
    // A moved watch counts from the odometer at its last firing, else at its setting; above the odometer (a backup from another phone), from now.
    const km0 = last ? last.km : w.setAt?.km;
    mem = { circle, set: Date.parse(w.created ?? '') || m.now, lastAt: last?.at ?? null, lastPlace: last?.place ?? null, km0: typeof km0 === 'number' && Number.isFinite(km0) ? Math.min(km0, this.odometer) : this.odometer, setAt: w.setAt };
    this.#mem.set(key, mem);
    type.start?.(w.when, m, mem);
    return mem;
  }

  /** Whether a watch is looked at now: the play's or an open conversation's that isn't happening, live mode for GPS, time watches anywhere (choices 2 and 3). @param {TriggerType} type @param {string} scope */
  #looked(type, scope) {
    return this.#inPlay(scope) && !(type.gps && !this.on) && (scope === this.#trip || type.type === 'time' || (scope === this.#scope() && !this.#happening(scope)));
  }

  /** Looks at every watch now (spec §11.3), fires what is due as one wake, and sets the clock for the next. @param {{ newFix?: boolean, change?: Moment['change'], past?: boolean, lost?: boolean }} [o] */
  async #check(o = {}) {
    if (this.#elsewhere()) return;
    await this.#follow();
    if (o.change === undefined && !o.past) o = { ...o, change: this.#settle() };
    const m = this.#moment(o);
    // The drive has ended. What fires in this same moment is said first, with voice as it was.
    if (this.#late && this.#dueBy !== null && m.now >= this.#dueBy) this.#late = false; // no good fix came: it ends
    let ended = this.#voiceLapse !== null && m.now >= this.#voiceLapse && !this.#late;
    // Green a moment ago, by the last good fix (a coarse reading or a place the user gives says no speed): the speeds say moving fast again, and the activity takes its 30 s to follow. No drive ended.
    if (ended && (this.#tracker.speed ?? 0) >= FAST_FROM && m.now - this.#tracker.fixAt <= SETTLE_MS) {
      this.#voiceLapse = m.now + SETTLE_MS;
      ended = false;
    }
    if (ended) {
      this.#voiceLapse = null;
      this.#driveEnding = true;
    }
    if (this.on && this.shown && this.#stateAt !== null && m.now - this.#stateAt >= HEARTBEAT_MS) this.#log(this.#tracker.beat(m.now));
    /** @type {Fired[]} */
    const fired = [];
    try {
      await this.#look(m, this.#trip ?? ME, fired);
    } finally {
      this.#schedule(m); // whatever failed, the clock goes on
      if (ended) this.#driveEnd();
    }
    // Most checks only move a time a little (a new fix): calm. One that said a reminder: urgent (6b choice 3).
    this.#tellReminders(fired.length ? 'urgent' : 'calm');
  }

  /** Whether the user is driving, for voice: moving fast, or it ended only a moment ago (a light, a queue). */
  #driving() {
    return this.on && (this.#driveEnding || this.activity === 'moving-fast' || (this.#voiceLapse !== null && this.clock.now() < this.#voiceLapse));
  }

  /** Voice stays off for this drive, or no longer. Off while not driving is just off. @param {boolean} on */
  #hush(on) {
    if (this.#late) { // a choice since the page opened: the late end is no longer hers
      this.#voiceLapse = null;
      this.#late = false;
      this.#keepRecord();
    }
    if (this.#stale === 'owed') { // the same
      this.#stale = 'told';
      this.#keepRecord();
    }
    if (on === this.#hushed || (on && !this.#driving() && !this.#stale)) return;
    this.#hushed = on;
    this.#keepRecord();
  }

  /**
   * A drive ended: said once, whichever way voice is. A simulation's is its own: the user's setting stays. Voice holds on until the exchange
   * it is in is over (she finishes her sentence, the user's turn is heard), and a reminder that fired in this same moment is said first.
   */
  #driveEnd() {
    if (!this.#sim) this.agent.holdVoice?.();
    this.#driveEnding = false;
    if (!this.#stale && !this.#tracker.unsure) this.#hushed = false; // the road may go on: a good fix says
    this.#keepRecord();
    if (!this.#sim) this.#tellDriveEnd();
    this.#tellActivity();
  }

  #tellDriveEnd() {
    this.#driveEndOwed = this.#driveEnds.size === 0;
    for (const fn of this.#driveEnds) {
      try {
        fn();
      } catch (e) {
        console.warn(/* en */ 'a drive-end listener failed', e);
      }
    }
  }

  /** A change as the triggers hear it: they read its time only from a stale record. @param {NonNullable<Moment['change']>} c */
  #heard(c) { return this.#stale ? c : { ...c, at: undefined }; }

  /** The activity, asked without a new fix: a held change completes on time, and a quiet GPS after a slow speed is still. @returns {Moment['change']} */
  #settle() {
    if (!this.on || !this.shown) return null;
    const c = this.#tracker.tick(this.clock.now());
    if (!c) return null;
    const heard = this.#heard(c);
    this.activity = c.to;
    this.#log(this.#changeData(c));
    this.#tellActivity();
    this.#tell();
    return heard;
  }

  /**
   * A change of activity as the log keeps it (no position); moving fast ending starts the clocks the triggers and voice read: no hold for voice past a bound, nor from a stale record,
   * whose end is told now unless it was, or a choice of voice's cancelled it.
   * @param {Change} c
   */
  #changeData(c) {
    if (c.from === 'moving-fast') {
      this.#fastEnded = c.at;
      if (this.#stale) this.#hushed = false;
      if (this.#stale !== 'told') this.#voiceLapse = c.noFix || this.#stale ? c.at : c.at + VOICE_HOLD_MS;
    } else if (c.to === 'moving-fast') this.#voiceLapse = null;
    else if (this.#voiceLapse === null) {
      if (this.#stale && this.#hushed) this.#voiceLapse = c.at + VOICE_HOLD_MS; // lasts through a light, as on any drive
      else this.#hushed = false; // no drive is left for it to last through
    }
    this.#stale = null;
    return { from: c.from, ...(c.from === 'moving-fast' ? { ended: c.at } : {}), ...c.why };
  }

  /**
   * Each change of activity, each HEARTBEAT_MS it stays, each km of way and going off screen: the one record a restart reads (odometer and odo
   * of one moment, so the way since counts at the first fix back), and a state entry for the Trace, not read back. A simulation's are not kept.
   * @param {Record<string, any>} [extra]
   */
  async #log(extra = {}) {
    if (this.#sim) return;
    const now = this.clock.now();
    const speed = this.#tracker.speed;
    const odometer = round3(this.odometer);
    this.#stateAt = now;
    this.#savedKm = odometer;
    this.#keepRecord();
    const data = { activity: this.activity, from: this.activity, speed: speed === null ? null : Math.round(speed * 10) / 10, odometer, ...extra };
    await logEvent(this.store, SYS_DEVICE, { type: 'state', actor: 'system', data }, now).catch((e) => this.#fail(e));
  }

  /**
   * The one record a restart reads. activity: the tracker's, so a stale one goes on saying moving fast. heldEnd: the date a stale record's hold will end with. due: when a drive's end is still to be told to voice.
   * at: how old what it says is, so a hold keeps the last evidence's (a fix that moved the odometer is that): reloads can't renew it.
   */
  #keepRecord() {
    if (this.#sim) return;
    const o = this.#odo;
    const now = this.clock.now();
    const at = this.#tracker.holding ? Math.max(this.keep.get()?.at ?? now, o?.at ?? 0) : now;
    this.keep.set({ at, odometer: round3(this.odometer), odo: o && { lat: o.lat, lng: o.lng, at: o.at, accuracy: o.accuracy }, activity: this.#tracker.activity, ended: this.#fastEnded, heldEnd: this.#tracker.heldEnd, due: this.#voiceLapse, hushed: this.#hushed, stale: this.#stale });
  }

  /**
   * annai started: the odometer and its place, whatever the record's age; with GPS on, the activity and when moving fast ended, if under SAME_DRIVE_MS old.
   * Older, or stale already, a record that says moving fast goes to the tracker as a gap with no bound (#stale): nothing shows and nothing fires until a reading says; silence never does.
   */
  #restore() {
    const now = this.clock.now();
    const r = this.keep.get();
    this.odometer = this.#savedKm = r?.odometer ?? 0;
    this.#odo = r?.odo ?? null;
    if (!this.on) return;
    this.#stateAt = r?.at ?? now; // the beats go on as if the page had not been away
    if (!r || r.activity === 'unknown') { // a silent end's 30 s go on
      if (r?.stale && now - r.at < SAME_DRIVE_MS) { this.#hushed = r.hushed === true; this.#stale = r.stale; }
      return;
    }
    // A drive's end not yet told to voice is told whatever the record's age (a page killed in the hold has not said it): on time when it is still ahead, else at the first good fix.
    if (typeof r.due === 'number') {
      this.#voiceLapse = r.due;
      if (r.due <= now) this.#late = true; // she may be driving again by now: the first good fix says
    }
    this.#hushed = r.hushed === true && (r.activity === 'moving-fast' || this.#voiceLapse !== null);
    const old = now - r.at >= SAME_DRIVE_MS;
    if (r.activity === 'moving-fast' && (old || r.stale)) {
      this.#stale = r.stale ?? 'owed';
      this.#tracker.restore(r.activity, now, { from: this.#odo, old: true, heldEnd: typeof r.heldEnd === 'number' ? r.heldEnd : null });
      return;
    }
    if (old) return;
    this.#restored = r.activity;
    this.activity = r.activity;
    this.#tracker.restore(this.activity, now, { from: this.#odo });
    this.#fastEnded = r.ended ?? null; // an end still to tell is in r.due
  }

  /** One app.start entry for each page load, once the installed plugins have started, so one that follows the log (Remote trace) sees it. */
  logStart() {
    return this.#run(() => logEvent(this.store, SYS_DEVICE, { type: 'app.start', actor: 'system', data: { gps: this.on ? 'on' : 'off', activity: this.#restored ?? 'unknown' } }, this.clock.now()).catch((e) => this.#fail(e)));
  }

  /** The watches and the plan looked at (#check), and what fired fired. @param {Moment} m @param {string} play @param {Fired[]} fired */
  async #look(m, play, fired) {
    for (const [scope, list] of [...this.#watches]) {
      if (!this.#inPlay(scope)) continue; // the user's own watches aren't due, or expired, on a simulation's clock
      for (const w of [...list]) {
        if (expired(w, m.now)) {
          await this.#drop(scope, w).catch((e) => this.#fail(e)); // gone from live mode, if not from its file
          continue;
        }
        const type = TYPES.get(w.when.type);
        if (!type) {
          await this.#retire(scope, w).catch((e) => this.#fail(e));
          continue;
        }
        // A broken watch, or one with GPS off, is one not looked at: it keeps what it remembered (a dwell is told only at a look whose fix finds
        // them inside, triggers.js; an enter or a leave found on the other side is told then, true if late).
        if (!this.#looked(type, scope) || type.validate(w.when)) continue; // a broken watch never fires; watch_list says why
        const f = type.check(w.when, m, this.#memFor(type, w, scope, m));
        if (f) fired.push(this.#firedOf(scope, w, type, f, m.now));
      }
    }
    for (const w of this.#plan) {
      if (!w.repeat && this.spent(play, w)) continue;
      // A piece, or an item's end, is made only with the page in view: a hidden look (a plan file read again) would spend it where nobody heard it.
      if (onScreen(w) && !this.shown) continue;
      const f = PLAN.check(w.when, m, this.#memFor(PLAN, w, play, m));
      if (f) fired.push(this.#firedOf(play, w, PLAN, f, m.now));
    }
    if (fired.length) await this.#fire(fired, m.now);
  }

  /** @param {string} scope @param {Watch} watch @param {TriggerType} type @param {Firing} firing @param {number} now @returns {Fired} */
  #firedOf(scope, watch, type, firing, now) {
    // A catch-up's firings are late by how long ago they came due. A piece is counted late in any look (#deliver says none that is): a time piece found well
    // after its moment (patched on to an item that has begun, or a trip opened part-way through the item's first three hours) is wrong said then, as after a catch-up.
    const late = (this.#catch || watch.prepared) && firing.at !== undefined && now - firing.at >= LATE_MS ? Math.round((now - firing.at) / MIN) : 0;
    const say = firing.say ?? watch.say;
    return { scope, watch, type, firing, late, ...(this.#catch ? { away: this.#catch.how } : {}), fallback: firing.fallback ?? watch.fallback, ...(say ? { say } : {}) };
  }

  /**
   * Makes each firing, then wakes Shiori: one wake a conversation (spec §6.1). A catch-up only collects what is due, once a watch, and makes it as it delivers
   * it (#endCatchUp): a page that dies while it waits for a fix leaves its watches as they were, to fire again at the next start. @param {Fired[]} list @param {number} now
   */
  async #fire(list, now) {
    const c = this.#catch;
    if (c) {
      for (const x of list) if (!c.fired.some((y) => y.scope === x.scope && y.watch.id === x.watch.id)) c.fired.push(x);
      return;
    }
    const done = await this.#made(list, now);
    if (done.length) await this.#deliver(done);
  }

  /**
   * Logs each firing and remembers it (its watch's memory; a one-time watch goes): from then on it doesn't fire again, so only what goes on to be delivered
   * is made. @param {Fired[]} list @param {number} now @param {boolean} [catchUp] @returns {Promise<Fired[]>} those made: a removed trip's aren't
   */
  async #made(list, now, catchUp = false) {
    const open = this.#scope();
    /** @type {Fired[]} */
    const done = [];
    for (const x of list) {
      if (x.scope !== open && !(await this.#exists(x.scope))) {
        this.#watches.delete(x.scope); // a trip that was removed: nothing more goes into it (spec §4.9)
        continue;
      }
      const key = this.#key(x.scope, x.watch.id);
      const f = { ...x.firing, place: this.#stampPlace(x.watch, x.firing) };
      // An arrival names its zone, so its stamp's day is the day where it was earned (spec §13): the plan item's, else the phone's.
      const when = /** @type {any} */ (x.watch.when);
      const tz = isArrival({ type: when?.type, event: when?.event }) ? (validZone(when?.tz) ? when.tz : this.timeZone()) : null;
      // Made with the page in view, it is said there or handed to the phone (#handOver), and one the phone has shown has reached them; a card given out of view was seen by no
      // one. So a copy that comes from now on is a double, and the entry says so to the service worker (`said`: the key the relay's copy carries), the one write point.
      const said = this.shown || this.#shownFor(x) !== undefined ? this.#keyOf(x.scope, x.watch) : null;
      // A firing the log can't take still fires, once: it is told, never tried again at every check.
      await logEvent(this.store, x.scope, {
        type: 'trigger.fired', actor: 'system',
        data: {
          watch: x.watch.id, type: x.watch.when.type, ...(x.watch.when.event ? { event: x.watch.when.event } : {}), ...(forAt(x.watch) !== null ? { for: forAt(x.watch) } : {}), owner: x.watch.owner, text: f.text, fallback: x.fallback,
          ...(x.late ? { late: x.late } : {}), ...(f.place ? { place: f.place } : {}), ...(x.watch.when.type === 'moved' ? { km: round3(this.odometer) } : {}), ...(tz ? { tz } : {}), ...(catchUp ? { catchUp: true } : {}), ...(this.online ? {} : { offline: true }), ...(x.watch.prepared ? { prepared: true } : {}), ...(said ? { said } : {}),
        },
      }, now).catch((e) => this.#fail(e));
      this.#fired.set(key, { at: now, place: f.place ?? null, ...(forAt(x.watch) !== null ? { for: /** @type {number} */ (forAt(x.watch)) } : {}), ...(x.watch.when.type === 'moved' ? { km: this.odometer } : {}) });
      const mem = this.#mem.get(key);
      if (mem) {
        mem.lastAt = now;
        mem.km0 = this.odometer;
        if (f.place) mem.lastPlace = f.place;
      }
      done.push(x);
      // A one-time watch goes; a watch file that can't be removed is told, and the reminder still comes.
      if (x.watch.owner !== 'system' && !x.watch.repeat) await this.#drop(x.scope, x.watch).catch((e) => this.#fail(e));
    }
    return done;
  }

  /**
   * Wakes Shiori for what fired. In another conversation (a time watch of a trip that isn't open):
   * its reminders now, and the wake written into it for when it opens (choice 3).
   * @param {Fired[]} list @param {'trigger' | 'catch-up'} [kind] @param {string} [header]
   * @param {{ scope: string, text: string }[]} [opened] notifications the user opened (spec §11.6)
   */
  async #deliver(list, kind = 'trigger', header = '', opened = []) {
    const open = this.#scope();
    /** @type {Map<string, Fired[]>} */
    const by = new Map();
    for (const x of list) if (!x.firing.quiet) by.set(x.scope, [...(by.get(x.scope) ?? []), x]);
    /** @type {Map<string, string[]>} */
    const notes = new Map();
    for (const o of opened) notes.set(o.scope, [...(notes.get(o.scope) ?? []), o.text]);
    for (const scope of notes.keys()) if (!by.has(scope)) by.set(scope, []);
    for (const [scope, all] of by) {
      // A piece Shiori wrote ahead (plan ahead, §5) is said by annai itself, as written, the same online and offline, and wakes nobody: no model
      // request, no wake held for when the connection comes back. Said first: its moment is now, and nothing else waits on it. A time piece found LATE_MS late
      // or more (a catch-up's, or any look's: #firedOf) was made and logged, and is not said: the words of a moment ("in ten minutes the sun sets") are wrong
      // said late (§6.1). Only a time piece has a lateness: the circle's and the arrival's fire from a fix of now.
      const pieces = all.filter((x) => x.watch.prepared && !x.late);
      if (pieces.length) await this.agent.remind(pieces.map((x) => ({ watch: x.watch.id, text: x.fallback, prepared: /** @type {{ path: string, title: string }} */ (x.watch.prepared) })), scope, { aloud: true });
      // An item's end is annai's own line, at once, in every mode (part 2, §3.4): said as a piece is, with Live open too (aloud; Halves #pieces), in no wake,
      // and nothing holds it.
      const ends = all.filter((x) => atEnd(x.watch));
      if (ends.length) await this.agent.remind(ends.map(fallbackOf), scope, { aloud: true });
      const xs = all.filter((x) => !x.watch.prepared && !atEnd(x.watch));
      // With nothing else fired and no notification opened, nobody is woken; but an end alone, online, open and spare (CHECK.ended: time to fill or nothing
      // more on the plan today, no piece read as given there: its item's last arrival at this place, C485 in docs/limitations.md), wakes her to add to the line (part 2, §3.2, U192), owing nothing.
      if (!xs.length && !notes.has(scope)) {
        const [x] = all;
        if (all.length === 1 && ends.length && x.firing.spare && this.online && scope === open)
          await this.agent.wake({ kind, text: [header, this.#reason(x)].filter(Boolean).join(' '), fallbacks: [], titles: [String(x.watch.when.title)], scope, fleeting: true });
        continue;
      }
      // A reminder whose notification the phone showed has reached the user: annai doesn't show it again.
      const fallbacks = xs.filter((x) => this.#shownFor(x) === undefined).map(fallbackOf);
      const reasons = xs.map((x) => this.#reason(x));
      // What fired, for the wake's line, which draws no link: a plan item's title, or a watch's reminder as plain words; never annai's own English.
      const titles = xs.map((x) => (planned({ watch: x.watch.id }) ? x.watch.when.title : plainReminder({ watch: x.watch.id, text: x.watch.fallback }))).filter((s) => typeof s === 'string' && s);
      const lines = notes.get(scope) ?? [];
      // An urgent alert is said at once in a live voice session (drive-test design §7); a catch-up is late already.
      const urgent = kind === 'trigger' && xs.some((x) => x.watch.urgent === true);
      if (scope !== open) {
        if (fallbacks.length) await this.agent.remind(fallbacks, scope, { urgent });
        await this.agent.wake({ kind, text: [...lines, ...reasons].join(' '), scope, titles });
        continue;
      }
      const text = [header, ...lines, ...reasons].filter(Boolean).join(' ');
      if (!this.online) {
        // No connection: annai says the reminders itself now (said on screen only if the page is in view, see #made); Shiori hears of them when it is back (spec §17, choice 8).
        if (fallbacks.length) await this.agent.remind(fallbacks, scope);
        this.#held.push({ scope, text });
        continue;
      }
      // With the scope read at the start: another conversation may open while an earlier firing is written, and this wake then lands by its own rule (the agent's wake: Halves.wake with Koe on, Agent.wake without).
      await this.agent.wake({ kind, text, fallbacks, titles, scope, ...(urgent ? { urgent } : {}) });
    }
  }

  /**
   * When the phone showed this firing's notification, if it did: one shown before the firing came due was for an
   * earlier one, and doesn't count. @param {Fired} x @returns {number | undefined}
   */
  #shownFor(x) {
    const n = this.#notified.get(this.#keyOf(x.scope, x.watch));
    const due = x.firing.at;
    // For the time this firing came due, or shown no earlier than a minute before it (the relay sends 30 s after; clocks differ).
    return n && due !== undefined && (n.at === due || n.t >= due - SHOWN_SLACK_MS) ? n.t : undefined;
  }

  /**
   * The reminders annai has made and the log still owes the traveller, the rule the next open goes by (Transcript #owing), in the conversation the agent has read: another may be
   * opening. Each under the key it fired with, wherever its plan item is by now. @returns {InHand[]}
   */
  #ungiven() {
    const scope = this.agent.scope ?? ME;
    return (this.agent.owedReminders ?? []).filter((r) => !r.answer).map((r) => ({
      key: named(scope, r.watch, this.#fired.get(this.#key(scope, r.watch))?.for), scope, watch: r.watch, body: plainReminder(r), own: /** @type {const} */ (true),
    }));
  }

  /**
   * What annai has in hand as it goes out of view, handed to the phone, with sound, a connection or none (spec §11.6): what the log owes (a ring doesn't settle it: annai still gives
   * it when they look), and what a catch-up has found and not made (#endCatchUp), which counts as shown by the phone. Not one the phone has sounded already, nor one of an archived
   * trip or of one a simulation left, which remind of nothing. Read and marked before the call returns, so a page that is told twice, or that goes away again at once, rings once; one
   * the phone doesn't take is let go of again.
   */
  #handOver() {
    if (this.#sim) return;
    const t = this.clock.now();
    const owed = this.#ungiven().filter((x) => !this.#rang.has(x.key) && !this.#notified.has(x.key) && this.#rows.has(x.scope) && !this.#still.has(x.scope));
    const found = (this.#catch?.fired ?? []).filter((x) => reminds(x.watch) && !atEnd(x.watch) && x.firing.at !== undefined && this.#shownFor(x) === undefined);
    for (const x of owed) this.#rang.add(x.key);
    for (const x of found) this.#notified.set(this.#keyOf(x.scope, x.watch), { t, at: x.firing.at });
    /** @type {InHand[]} */
    const list = [...owed, ...found.map((x) => ({ key: this.#keyOf(x.scope, x.watch), scope: x.scope, watch: x.watch.id, body: plainReminder(fallbackOf(x)) }))];
    if (!list.length) return;
    const shown = this.handOver(list).catch((e) => { this.#fail(e); return /** @type {string[]} */ ([]); });
    this.#handing = Promise.all([this.#handing, shown.then((keys) => {
      for (const { key, own } of list) if (!keys.includes(key)) (own ? this.#rang : this.#notified).delete(key);
    })]);
  }

  /** A reminder that is given takes the notification #handOver showed for it along, once someone looks: a card on a page out of view reached no one. */
  #closeGiven() {
    if (this.shown) this.closeGiven(this.#ungiven().map((x) => x.key));
  }

  /** What fired, in words for Shiori's wake; with when its notification was shown, if it was (spec §11.6). @param {Fired} x */
  #reason(x) {
    const key = this.#keyOf(x.scope, x.watch);
    const shown = this.#shownFor(x);
    this.#notified.delete(key);
    this.#rang.delete(key);
    const notes = [
      x.late ? /* en */ `late by ${x.late} min: annai was ${x.away === 'start' ? 'closed' : /* en */ 'off screen'}` : '',
      shown !== undefined ? /* en */ `its notification was shown at ${timeIn(shown, this.timeZone())}` : '',
    ].filter(Boolean);
    const late = notes.length ? ` (${notes.join('; ')})` : '';
    if (x.watch.owner === 'system') return `${x.firing.text}${late}.`;
    const whose = x.watch.owner === 'shiori' ? /* en */ 'Your watch' : /* en */ `The watch of ${x.watch.owner}`;
    return /* en */ `${whose} ${x.watch.id} (${describe(x.type, x.watch)}) fired: ${x.firing.text}${late}. Its reminder: ${quote(x.watch.fallback)}`;
  }

  /**
   * An arrival's place, named when it is at a plan place or a place a namer knows, so its stamp
   * comes from the log alone (spec §13, choice 1). Other places are as they came, and a stop by a plan place (quiet) that no plan
   * place names: at the gate, a namer's hotel by the airport would be a second stamp for one visit.
   * @param {Watch} w @param {import('./triggers.js').Firing} f
   */
  #stampPlace(w, { place: p, quiet }) {
    if (!p || p.name || !isArrival({ type: w.when?.type, event: /** @type {any} */ (w.when)?.event })) return p;
    /** @type {{ name: string, m: number } | null} */
    let best = null;
    for (const q of this.#places) {
      const d = meters(p, q);
      if (d <= STAMP_PLAN_M && (!best || d < best.m)) best = { name: q.name, m: d };
    }
    if (!best && !quiet) {
      for (const n of this.namers) {
        try {
          const r = n(p);
          if (r && r.m <= STAMP_POI_M && (!best || r.m < best.m)) best = r;
        } catch {
          // a namer that fails names nothing
        }
      }
    }
    return best ? { name: best.name, ...p } : p;
  }

  /** @param {string} scope */
  async #exists(scope) {
    return scope === ME || Boolean(await this.store.tx(['scopes'], 'readonly', (t) => t.getScope(scope)).catch(() => true)); // a failed read isn't a removed trip
  }

  /**
   * Whether a one-time watch has fired. The plan's leave, late and coming-up reminders are spent only
   * for the time they fired for: an item moved later gets them again. An arrival is spent only for the place it was made at
   * (madeAt; plan ahead, part 3, §3.3): an item whose place is swapped for another arrives again there,
   * so its piece is said.
   * @param {string} scope @param {Watch} w
   */
  spent(scope, w) {
    const f = this.#fired.get(this.#key(scope, w.id));
    if (!f) return false;
    const when = /** @type {any} */ (w.when);
    if (when?.type === 'plan' && when.event === 'arrived') return madeAt(f, when.place);
    const at = forAt(w);
    return at === null || f.for === undefined || f.for === at;
  }

  /**
   * A stored watch of a type annai doesn't have (one it no longer has: an older annai's file, a backup) can never fire: it goes, with one line in its
   * conversation, once its file is gone. The Conversation makes the line from the data (errorWords); message is the Trace's. @param {string} scope @param {Watch} w
   */
  async #retire(scope, w) {
    await this.#drop(scope, w);
    if (await this.#exists(scope)) await logEvent(this.store, scope, { type: 'error', actor: 'system', data: { kind: 'trigger', gone: true, watch: w.id, reminder: w.fallback, message: /* en */ `The watch ${w.id} was removed: annai has no trigger type ${w.when.type}.` } }, this.clock.now());
  }

  /** Removes a watch: fired once, cancelled, or expired. @param {string} scope @param {Watch} w */
  async #drop(scope, w, author = 'system') {
    this.#watches.set(scope, (this.#watches.get(scope) ?? []).filter((x) => x.id !== w.id));
    this.#mem.delete(this.#key(scope, w.id));
    if (await this.#exists(scope)) await removeWatch(this.ws, scope, w, author);
    this.#tellReminders('urgent');
  }

  /** One timer, for the next due watch (spec §11.2); while live or a read is owed, at least once a minute; at midnight, when play may change. Off screen, none. @param {Moment} m */
  #schedule(m) {
    this.#clearTimer();
    if (!this.shown) return;
    let next = this.on || this.#owed() ? m.now + RECHECK_MS : Infinity;
    const consider = (/** @type {number | null | undefined} */ t) => {
      if (typeof t === 'number' && Number.isFinite(t) && t > m.now && t < next) next = t;
    };
    if (this.on) consider(this.#tracker.due()); // an activity change held long enough, or a quiet GPS
    if (this.on) consider(this.#voiceLapse); // voice's hold after moving fast
    if (this.on && this.#late) consider(this.#dueBy); // a late end's wait for a fix
    if (this.on && !this.#sim && this.#stateAt !== null) consider(this.#stateAt + HEARTBEAT_MS);
    consider(nextDay(m.now, this.timeZone()));
    const play = this.#trip ?? ME;
    for (const [scope, list] of this.#watches) {
      if (!this.#inPlay(scope)) continue;
      for (const w of list) {
        if (w.expires) consider(Date.parse(w.expires));
        const type = TYPES.get(w.when.type);
        const mem = this.#mem.get(this.#key(scope, w.id));
        if (type?.next && mem && this.#looked(type, scope) && !type.validate(w.when)) consider(type.next(w.when, m, mem));
      }
    }
    for (const w of this.#plan) {
      const mem = this.#mem.get(this.#key(play, w.id));
      if (mem && (w.repeat || !this.spent(play, w))) consider(PLAN.next?.(w.when, m, mem));
    }
    if (next === Infinity) return;
    this.#timer = this.clock.set(() => {
      this.#timer = null;
      this.#bg(() => this.#check());
    }, Math.min(next - m.now, MAX_WAIT_MS));
  }

  #clearTimer() {
    if (this.#timer !== null) this.clock.clear(this.#timer);
    this.#timer = null;
  }
}

/** A watch's when, in words, whatever its file holds (spec §4.4). @param {TriggerType | undefined} type @param {Watch} w */
function describe(type, w) {
  if (!type) return /* en */ `${w.when.type} (annai has no such trigger type)`;
  const wrong = type.validate(w.when);
  return wrong ? /* en */ `${/^[aeiou]/i.test(type.type) ? 'an' : 'a'} ${type.type} watch, broken: ${wrong}, so it won't fire` : type.describe(w.when);
}

/**
 * Sorts trips last talked in first; ties go to the later start, then the id, so the choice is stable.
 * @param {[string, { start?: string, talked: number | null }]} a @param {[string, { start?: string, talked: number | null }]} b
 */
function lastTalked([a, x], [b, y]) {
  return (y.talked ?? 0) - (x.talked ?? 0) || String(y.start).localeCompare(String(x.start)) || b.localeCompare(a);
}

/** For the plan's reminders bound to an item's time (leave, late, coming up): that time; else null. @param {Watch} w @returns {number | null} */
function forAt(w) {
  const when = /** @type {any} */ (w.when);
  return when?.type === 'plan' && ['leave', 'late', 'coming-up'].includes(when.event) && typeof when.at === 'number' ? when.at : null;
}

/**
 * What a trip's plan says of a reminder, for telling whether a copy at the relay still holds: the item and its place, as data, which no
 * language, clock, position or phone zone changes. Every waiting copy carries a digest of this text: changing what it holds (a field
 * in `What`, an order) calls off all of them at that release's first sync. A test pins one digest. @param {Watch} w
 */
const saysOf = (w) => JSON.stringify([/** @type {any} */ (w.when).short, /** @type {any} */ (w.when).place]);

/** A location point as the log keeps it (spec §4.5). @param {Fix} f */
function pointData(f) {
  return {
    lat: round6(f.lat), lng: round6(f.lng), accuracy: Math.round(f.accuracy),
    ...(f.speed !== null ? { speed: Math.round(f.speed * 10) / 10 } : {}), ...(f.heading !== null ? { heading: Math.round(f.heading) } : {}),
    ...(f.source !== 'gps' ? { source: f.source } : {}),
  };
}
