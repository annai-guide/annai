import { tunePersonality } from './personalities.js';
import { toolList, definitions, runTool, toolSwitches, TALK, Stuck } from './tools.js';
import { webVia } from './via.js';
import { readAppSettings } from '../settings.js';
import { record, storedTexts, inputText } from './log.js';
import { blobBytes } from '../reach.js';
import { photoStub } from './compaction.js';
import { asideLabel, cardText, quote } from './blocks.js';
import { tracedFetch } from './net.js';
import { newId, talks, asks, fileEnd } from '../scopes.js';
import { isTextType } from '../paths.js';
import { oneLine } from '../tsv.js';
import { text, toBase64 } from '../bytes.js';
import { READING } from './instructions.js';
import { modelOf } from '../llm/config.js';
import { AllFailedError, whyOf, whyWords } from '../llm/fallback.js';

/** The most model calls a helper may make. */
export const TASK_STEPS = 25;
const SELF = ['task', 'skill', 'tune_personality', 'recall', 'mark_done'];
/** Tools whose calls and results recall leaves out: what they did is in the lines around them. */
const QUIET = ['speak', 'show', 'ask', 'sleep', 'wait', 'recall'];
/* en */ const TASK_SYSTEM = 'You are a helper working for Shiori, a travel guide in the annai app. Do the task with your tools, then reply with what you found, briefly, as plain text. '
  + `The user doesn't see you; Shiori does. ${READING} Don't invent facts; say what you couldn't find.`;

/**
 * Self tools (spec §7.2): the loop's own tools for Shiori herself.
 * @param {import('./loop.js').Agent} agent @returns {import('./loop.js').LoopTool[]}
 */
export function selfTools(agent) {
  /* en */ return [
    {
      name: 'tune_personality', pluginId: 'core', group: 'Self',
      description: 'Rewrite your personality (the whole Markdown file) to change how you behave, with a short reason the user will see. Facts about the user go in /me/memory.md instead. A review checks it, and it applies at your next wake. Give a new name to create another personality.',
      input: { type: 'object', properties: { text: { type: 'string', minLength: 1 }, reason: { type: 'string', minLength: 1 }, name: { type: 'string' } }, required: ['text', 'reason'] },
      run: async (/** @type {{ text: string, reason: string, name?: string }} */ i, /** @type {any} */ call) =>
        tunePersonality({ agent, name: i.name ?? (await agent.settings()).personality, text: i.text, reason: i.reason, callId: call.id, wake: call.wake }),
    },
    {
      name: 'task', pluginId: 'core', group: 'Self',
      description: 'Hand a piece of work to a helper on the utility model, with its own loop and some of your tools (not talking ones), and get back what it found. Good for research that takes many steps.',
      input: {
        type: 'object', required: ['prompt'],
        properties: { prompt: { type: 'string', minLength: 1 }, tools: { type: 'array', items: { type: 'string' } }, reasoning: { enum: ['off', 'low', 'medium', 'high'] } },
      },
      run: async (/** @type {{ prompt: string, tools?: string[], reasoning?: string }} */ i, /** @type {any} */ call) => {
        const taskId = newId('task');
        const switches = await toolSwitches(agent.ws);
        // Settings → Tools → Search via and Fetch via: Off takes annai's tool from her helper too. No model: her helper's request turns on no model's own
        // search or fetch, so with those chosen it keeps annai's tools (else it would have none).
        const { hide } = webVia({ web: (await readAppSettings(agent.ws)).web ?? {}, model: null, switches });
        const all = toolList({ registry: agent.registry, switches, loop: [] })
          .filter((t) => !TALK.includes(t.name) && !SELF.includes(t.name) && !hide.includes(t.name));
        const tools = i.tools?.length ? all.filter((t) => i.tools?.includes(t.name)) : all;
        /** @type {import('../llm/contract.js').Message[]} */
        const messages = [{ role: 'user', parts: [{ type: 'text', text: i.prompt }] }];
        agent.working(i.prompt.length > 40 ? `${i.prompt.slice(0, 40)}…` : i.prompt);
        let said = '';
        // The stuck check ends it (§6.6), and a telling that failed is not sent again in this task.
        const stuck = new Stuck();
        /** @type {Map<string, string>} */
        const failed = new Map();
        try {
          for (let step = 0; step < TASK_STEPS; step++) {
            const r = await agent.llm.call({
              role: 'utility', level: i.reasoning, signal: call.signal, scope: agent.scope, record: { tag: 'task', wake: call.wake },
              request: { system: TASK_SYSTEM, messages, tools: definitions(tools) },
            }).catch((e) => {
              // She is told why: that error's own words are "can't reach her model", though one that declined was reached.
              throw e instanceof AllFailedError ? new Error(whyWords(whyOf(e, { role: 'utility', online: agent.online() }), true)) : e;
            });
            said = r.reply.text || said;
            const cfg = await agent.llm.config();
            const calls = r.reply.parts.filter((/** @type {any} */ p) => p.type === 'tool_call');
            if (!calls.length) /* en */ return r.reply.text.trim() || 'The helper found nothing to report.';
            /** @type {import('../llm/contract.js').Part[]} */
            const results = [];
            for (const c of calls) {
              await record(agent.store, agent.scope, { now: agent.now(), type: 'tool.call', actor: 'shiori', data: { id: c.id, name: c.name, input: c.input, wake: call.wake, task: taskId } });
              const tool = tools.find((t) => t.name === c.name);
              // The helper's own model, the one that answered: its tools see what it takes (read's PDF, a photo).
              const model = cfg.models[r.modelId] ? modelOf(cfg.models[r.modelId]) : null;
              /* en */ const ran = tool
                ? await runTool(tool, c.input, { ...call, id: c.id, model, fetch: tracedFetch(agent.store, agent.scope, { tool: c.name, wake: call.wake }, agent.get) }, agent.store)
                : { output: { content: `Error: the helper has no tool called ${c.name}.`, isError: true }, ms: 0 };
              const { ms } = ran;
              // A photo or PDF reaches it as one, or in words from a model that can, as it does for Shiori (never as a bare stub).
              const output = await agent.describe(ran.output, call.wake, call.signal, model ?? { input: ['text'] }, failed, call.scope ?? agent.scope);
              await record(agent.store, agent.scope, { now: agent.now(), type: 'tool.result', actor: 'system', data: { id: c.id, name: c.name, ok: !output.isError, ms, wake: call.wake, task: taskId }, texts: [['content', output.content]] });
              const media = await mediaParts(agent.store, call.scope ?? agent.scope, output);
              results.push({ type: 'tool_result', id: c.id, content: media.lost.length ? `${output.content}\n${media.lost.join('\n')}` : output.content, ...(output.isError ? { isError: true } : {}) }, ...media.parts);
              if (stuck.see(c.name, c.input ?? {}, output.content)) /* en */ return `The helper stopped: it made the same call three times with the same result.${said ? ` What it had: ${said}` : ''}`;
            }
            if (stuck.cut(calls)) /* en */ return `The helper stopped: three of its replies in a row held a call cut short or broken.${said ? ` What it had: ${said}` : ''}`;
            messages.push({ role: 'assistant', parts: r.reply.parts }, { role: 'user', parts: results });
          }
          /* en */ return `The helper stopped after ${TASK_STEPS} steps without finishing.${said ? ` What it had: ${said}` : ''}`;
        } finally {
          agent.working(null);
        }
      },
    },
    {
      name: 'skill', pluginId: 'core', group: 'Self',
      description: 'Load a skill: instructions for a kind of situation, listed under Skills in your context. With file, one of the skill\'s own files, as listed after its text.',
      input: {
        type: 'object', required: ['name'],
        properties: { name: { type: 'string', minLength: 1 }, file: { type: 'string', description: 'A file of the skill, such as references/safety.md, as listed after its text.' } },
      },
      run: async (/** @type {{ name: string, file?: string }} */ i) => loadSkill(agent, i),
    },
    {
      name: 'recall', pluginId: 'core', group: 'Self',
      description: 'Bring back earlier conversation word for word, from before it was summarized: search it for a few words, the thing\'s name among them, or give the event range a summary names (from, to).',
      input: { type: 'object', properties: { query: { type: 'string' }, from: { type: 'integer', minimum: 1 }, to: { type: 'integer', minimum: 1 }, start: { type: 'integer', minimum: 0, description: 'Character to start from, for a long answer.' } } },
      run: async (/** @type {{ query?: string, from?: number, to?: number, start?: number }} */ i, /** @type {any} */ call) => recall(agent, i, call?.half),
    },
    {
      // Its result in the log is the mark: the next compaction may cut after it (loop.js compact, spec §6.5). It changes nothing else, so any
      // number of calls only moves one later cut between the usual size and the last three exchanges (one, when forced).
      name: 'mark_done', pluginId: 'core', group: 'Self',
      description: 'Mark that a task is done (a question answered, a booking filed, a plan settled): when the conversation is next summarized, it may cut right after this, so what follows stays word for word. It changes nothing else; recall still brings back what came before.',
      input: { type: 'object', properties: { done: { type: 'string', minLength: 1, description: 'What was done, in a few words.' } } },
      run: async () => 'Marked: the next summary may cut after this task.',
    },
  ];
}

/**
 * The photos and PDF a tool returned, as parts for a model that takes them, and a line for each whose bytes are no longer stored
 * (the helper is told, not left with a result that looks whole). Bytes named by their hash are read for the conversation's
 * scope: another trip's are not stored here (reach.js). @param {import('../types.js').Store} store @param {string} scope
 * @param {import('./tools.js').ToolOutput} output @returns {Promise<{ parts: import('../llm/contract.js').Part[], lost: string[] }>}
 */
async function mediaParts(store, scope, output) {
  /** @type {import('../llm/contract.js').Part[]} */
  const parts = [];
  /** @type {string[]} */
  const lost = [];
  for (const m of [...(output.images ?? []), ...(output.document ? [output.document] : [])]) {
    const data = m.data ?? (m.hash ? await blobBytes(store, scope, m.hash, { via: 'task' }).then((b) => (b ? toBase64(b) : '')) : '');
    const isDoc = m === output.document;
    if (!data) {
      /* en */ lost.push(`The ${isDoc ? 'PDF' : 'photo'}${m.path ? ` ${m.path}` : ''} couldn't be read: its file is no longer stored.`);
      continue;
    }
    parts.push(isDoc
      ? { type: 'document', mediaType: m.mediaType, data, ...(m.name ? { name: m.name } : {}) }
      : { type: 'image', mediaType: m.mediaType, data, ...(m.path ? { path: m.path } : {}), ...(m.region ? { region: m.region } : {}) });
  }
  return { parts, lost };
}

/** A text as recall compares it: small letters, no accents, full and half width alike. @param {string} s */
const plain = (s) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase();
/** A Latin, Cyrillic or Greek letter, or a digit: a word of these is looked for from where it begins. */
const SPACED = String.raw`[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{N}]`;

/**
 * What finds a word in a plain text. A SPACED one: its beginning (all but the last three letters, at least four) where a word begins, any ending;
 * three letters or fewer ("keys" is "key"): whole, or with an s. Any other: anywhere, a Japanese one without the kana it ends in (安い finds 安かった).
 * @param {string} word
 */
function formsOf(word) {
  const start = word.replace(/^(...)s$/, '$1').slice(0, Math.max(4, word.length - 3));
  return new RegExp(new RegExp(`^${SPACED}`, 'u').test(word) ? `(?<!${SPACED})${start}${start.length < 4 ? `s?(?!${SPACED})` : ''}` : word.replace(/\p{Script=Hiragana}+$/u, '') || word, 'u');
}

/**
 * Earlier conversation word for word (spec §7.2), with photos as stubs: an event range, or the places that hold the words,
 * the best first. Lines like "#12 user: …", "#15 Shiori said: …", "#16 read {…}".
 * @param {import('./loop.js').Agent} agent @param {{ query?: string, from?: number, to?: number, start?: number }} i
 * @param {string} [half] the half that called it (Koe calls Kokoro's tool too): the labels are in its words; Kokoro's when none is named
 */
async function recall(agent, i, half = 'kokoro') {
  // A search is of everything: 7 of 18 a small model wrote came with a range it made up, events 1 to 50 or 100 (gemini-3.5-flash-lite, 2026-12-22).
  if (i.query) i = { query: i.query, start: i.start };
  const shown = ['wake', 'msg.user', 'heard', 'out.speak', 'out.show', 'out.ask', 'reminder', 'tool.call', 'tool.result'];
  // By type: a day of location points isn't walked. A range bounds the lines shown, not the words written down for one later.
  const from = i.from ? { after: i.from - 1 } : {};
  const [listed, written, theirs] = await agent.store.tx(['events'], 'readonly', async (t) => [
    await t.listEvents(agent.scope, { types: shown, ...from, ...(i.to ? { before: i.to + 1 } : {}) }),
    await t.listEvents(agent.scope, { types: ['heard.text'], ...from }),
    await fileEnd(t, agent.scope),
  ]);
  // What came in someone else's file is quoted, each entry whole: its user, its Shiori and its annai aren't this conversation's. Quoted after the search,
  // which reads the words as they were.
  const whose = (/** @type {string} */ line) => line.replace(/^#(\d+) ([^]*)$/, (all, n, said) => (Number(n) < theirs ? `#${n} in the file: ${quote(said)}` : all));
  /** @type {any[][]} places: a line of the user's and what follows it, or a wake of annai's own and what follows */
  const places = [];
  for (const e of listed.filter((e) => !e.data?.task)) {
    // A line said while she works starts none, nor a wake that only carries her turn on.
    const opens = !e.data?.meanwhile && asks(e);
    if (opens || !places.length) places.push([]);
    places[places.length - 1].push(e);
  }
  // A search leaves out the last place, the turn she is in: the line she answers is there, and holds the words she looks for.
  if (i.query) places.pop();
  // A heard line's words as last written down (a live line's first ones come with it), as conversationLines reads them, wherever they landed.
  const words = new Map(written.map((e) => [e.data?.of, String(e.data?.text ?? '')]));
  const lines = async (/** @type {any[]} */ ex) => {
    const out = [];
    for (const e of ex) {
      const t = { ...e.data, ...(await storedTexts(agent.store, e)) };
      const photos = (Array.isArray(e.data?.images) ? e.data.images : []).map((/** @type {any} */ p) => ` ${photoStub(p)}`).join('');
      if (e.type === 'msg.user') out.push(`#${e.seq} user: ${t.text ?? ''}${photos}`);
      else if (e.type === 'heard') /* en */ out.push(`#${e.seq} ${t.dismissed ? (t.source === 'live' ? asideLabel(t, half).slice(1, -1) : 'someone said, not to Shiori') : 'user said'}: ${words.get(t.id) ?? t.text ?? '[audio]'}`);
      else if (e.type === 'out.speak') /* en */ out.push(`#${e.seq} Shiori said: ${t.text ?? ''}`);
      else if (e.type === 'out.show') {
        // What was on it, its place and its buttons too, in plain words: a field's name would be found on every card ("name"), and coordinates by a number ("36").
        const { title, text, place, links, choice, booking, image } = t.card ?? {};
        const each = (/** @type {any} */ x) => (Array.isArray(x) ? x : []); // a card stored before 2026-10-21 was not checked
        const on = [title, text, place?.name, place?.address, ...each(links).flatMap((l) => [l?.label, l?.url]), ...each(choice), booking, image];
        /* en */ out.push(`#${e.seq} Shiori showed: ${on.filter(Boolean).join(' — ') || cardText(t.card, Infinity)}`); // with none of these, a plugin's card: what it holds
      }
      else if (e.type === 'out.ask') /* en */ out.push(`#${e.seq} Shiori asked: ${t.question} (${(Array.isArray(t.options) ? t.options : []).join(' / ')})`);
      else if (e.type === 'reminder') /* en */ out.push(`#${e.seq} ${t.answer ? 'Shiori' : 'annai'} ${t.aloud ? 'said' : 'showed'}: ${t.text}`);
      else if (e.type === 'tool.call' && !QUIET.includes(t.name)) out.push(`#${e.seq} ${t.name} ${inputText(t)}`);
      else if (e.type === 'tool.result' && !QUIET.includes(t.name)) out.push(`#${e.seq} → ${String(t.content ?? '').slice(0, 1500)}${photos}`);
      else if (e.type === 'wake') {
        const others = (t.reasons ?? []).filter((/** @type {any} */ w) => w.kind !== 'user' && w.kind !== 'heard');
        if (others.length) out.push(`#${e.seq} [annai] ${others.map((/** @type {any} */ w) => w.text).join('; ')}`);
      }
    }
    return out;
  };
  let picked = await Promise.all(places.map(lines));
  let note = '';
  if (i.query) {
    const parts = [...new Intl.Segmenter(undefined, { granularity: 'word' }).segment(plain(i.query).replace(/[^\p{L}\p{M}\p{N}]+/gu, ' '))].map((s) => s.segment).join(' ');
    // An unknown kana word comes in single letters (ごま as ご, ま): join them. A lone one is a particle (の), a lone Latin letter the s of "neighbor's":
    // no word, unless there is nothing else (B&B, U.S.).
    const asked = parts.replace(/(?<=(?:^| )\p{Script=Hiragana}) (?=\p{Script=Hiragana}(?: |$))/gu, '').split(' ').filter(Boolean);
    const long = asked.filter((w) => !/^[\p{Script=Hiragana}\p{Script=Latin}]$/u.test(w));
    const sought = long.length ? long : asked;
    const forms = sought.map(formsOf);
    const hits = (/** @type {string[]} */ ls) => forms.map((f) => ls.some((l) => f.test(l)));
    // A word counts where it is, and again in what the user told, not asked (a photo's stub may follow the "?").
    const all = picked.map((ls) => ls.map((l) => plain(l.replace(/^#\d+ /, '')))).map((ls) => [...hits(ls), ...hits(ls.filter((l) => /^user/.test(l) && !/[?؟]\s*(\[photo[^]*)?$/.test(l)))]);
    // Best first, so a long answer's first piece holds it; between equals, the later.
    const best = all.map((h, at) => ({ at, score: h.filter(Boolean).length })).filter((x) => x.score).sort((a, b) => b.score - a.score || b.at - a.at);
    /* en */ if (!best.length) return `Nothing found for "${i.query}": it may have been said in other words. Try another word, or ${half === 'koe' ? 'ask Kokoro' : 'from and to with no words'}, before you say it was never said.`;
    const missing = sought.filter((_, n) => !all.some((h) => h[n])).map((w) => `"${w}"`);
    /* en */ if (missing.length) note = `No line has ${missing.join(', ')}; it may have been said in other words.`;
    // The best twenty places come with their turn before and their next two, and with the turn right before the found one and before each of those two, whoever's
    // it was: a "yes" may answer an offer annai made unasked, and what she did on her own after a line is what came of it. A turn of theirs holds a line of
    // theirs, one typed while a turn of annai's own runs too. One before: searched by what came of it, the offer is there though a reminder stands between.
    // Two after: in our test talks (made-up trips, real models) they answered in the next (8 of 8); a tap after other words is one later. Twenty: searching each
    // long word of 872 lines of test talk, her lines holding it were on the first page 1,566 times of 1,825 with turns beside every place, 1,779 with twenty. Of
    // a turn beside, only what was said; no line twice.
    const turn = (/** @type {number} */ n, /** @type {number} */ step) => { do n += step; while (places[n] && !places[n].some(talks)); return n; };
    const given = new Set();
    picked = best.map(({ at }, k) => (k < 20 ? [turn(at, -1), ...[at, turn(at, 1), turn(turn(at, 1), 1)].flatMap((n) => [n - 1, n])] : [at])
      .flatMap((n) => (picked[n] ?? []).filter((l) => (n === at || /^#\d+ (user|Shiori)/.test(l)) && !given.has(l) && given.add(l))));
  }
  // An entry is one line, so only annai's own "#n user: " says what they said. Written so here, after the search, which reads the words as they were.
  const text = [note, ...picked.map((ls) => ls.map((l) => oneLine(whose(l))).join('\n'))].filter(Boolean).join('\n\n');
  const start = Math.max(0, i.start ?? 0);
  const piece = text.slice(start, start + 20_000);
  const rest = text.length - start - piece.length;
  /* en */ return rest > 0 ? `${piece}\n… ${rest} more characters; recall again with start: ${start + piece.length}` : piece || 'Nothing there.';
}

/** Kinds of file a skill's scripts and notes come as, read as text whatever their type says. */
const TEXT_FILE = /\.(py|sh|js|mjs|ts|yaml|yml|toml|ini|cfg|txt|md|csv|json)$/i;
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
/** The largest image of a skill's that Shiori is sent. */
const SKILL_IMAGE_MAX = 5 * 1024 * 1024;

/**
 * The skill tool (spec §7.2): a skill's text, with a line naming its other files; or one of them:
 * text as text (scripts too: annai never runs them), a photo as a photo, else said what it is.
 * Each name's owner's skill, as in her context.
 * @param {import('./loop.js').Agent} agent @param {{ name: string, file?: string }} i
 */
async function loadSkill(agent, i) {
  const skills = agent.registry.list('skill').filter((s) => s?.name);
  const s = skills.find((x) => x.name === i.name);
  if (!s) /* en */ return `There is no skill called "${i.name}". Skills: ${skills.map((x) => x.name).join(', ') || 'none yet'}.`;
  const files = typeof s.files === 'function' ? /** @type {string[]} */ (await s.files()) : [];
  const file = i.file === undefined || i.file === '' ? '' : String(i.file).replace(/^(\.\/)+/, '');
  const got = file && typeof s.read === 'function' ? await s.read(file) : null;
  if (!got) {
    // A file that isn't there still gets her the skill: 18 of 19 real runs that passed one to a skill with none never read it.
    const body = String(typeof s.text === 'function' ? await s.text() : s.text ?? '');
    const all = files.length ? `${body}\n\nFiles in this skill (read one with skill({ name: "${s.name}", file })): ${files.join(', ')}` : body;
    /* en */ return file ? `There is no file ${file} in the skill ${s.name}; its text follows.\n\n${all}` : all;
  }
  const type = String(got.type ?? 'application/octet-stream');
  if (isTextType(type) || TEXT_FILE.test(file)) return text(got.bytes);
  if (IMAGE_TYPES.includes(type) && got.bytes.byteLength <= SKILL_IMAGE_MAX) {
    /* en */ return { content: `${file}, an image from the skill ${s.name}.`, images: [{ mediaType: type, data: toBase64(got.bytes) }] };
  }
  /* en */ return `${file} is ${type}, ${got.bytes.byteLength} bytes: annai can't show this kind of file.`;
}
