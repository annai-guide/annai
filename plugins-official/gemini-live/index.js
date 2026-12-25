/**
 * Gemini Live (the Koe and Kokoro plan, K4): Google's BidiGenerateContent over a WebSocket that annai opens. It
 * speaks the protocol as gemini-3.8-live was measured to on 2026-10-19:
 * - the key goes in the address (`?key=`), the only way a browser's WebSocket can give it;
 * - its JSON comes in binary frames;
 * - 16-bit PCM in at 16 kHz, 24 kHz out, in a burst faster than it plays;
 * - turns are manual (`activityStart`, `activityEnd`, automatic detection off): streaming speech alone never ended one;
 * - tools are declared as `parametersJsonSchema` (`parameters` refuses `additionalProperties`), and a call answered
 *   with `scheduling: "SILENT"` beside its response adds no filler turn (with it inside the response, it did);
 * - proactive audio (staying quiet to chatter) is a v1alpha field: v1beta refuses it with 1007 "Unknown name", and
 *   annai opens once more on v1beta without it (decision 11);
 * - errors are closes: 1007 for a bad field and for "API key not valid", 1008 for an unknown model;
 * - languages (phase 2; Google's Live guide and API reference, read 2026-10-22): native audio output models "automatically choose the
 *   appropriate language and don't support explicitly setting the language code", so no speechConfig.languageCode is sent (it takes one code
 *   anyway); they may be told in the system instruction which languages to speak, and annai always does (the instructions it is given hold the
 *   languages section). Input transcription takes `languageCodes`, several BCP-47 hints ("If omitted or empty, defaults to automatic language
 *   detection"), in the guide's own codes (en, ja, zh-Hans), and only when every language listed has one (Cantonese has none); a session that
 *   refuses the field opens again without it, and again if it then refuses the proactive audio (two reopens at most);
 * - thinking: annai sends no level, and gemini-3.8-live-extended-thinking, which closes with 1007 without one, is out of the list (2026-11-05): with a level it made no tool call in
 *   12 of 12 free-key runs; on a paid key it made the call in 2 of 2, but 2 to 14 s behind a filler line. Koe only relays, and gemini-3.8-live calls at once;
 * - usage comes once a turn, with turnComplete, by modality; thinking is counted apart from the response;
 * - generationComplete, a message of its own, says a turn is all made (its `made`): measured 2026-11-12 on gemini-3.8-live, it came for every
 *   turn (235 of 235), never before its last audio chunk (0 of 234), never inside a pause in her sound (0 of 107), never after turnComplete
 *   (0 of 216), and within 17 ms after a toolCall; a turn the user cut could have it already (3 of 5), so it says made, not heard;
 * - a turn cut off ends with `interrupted`, then a turnComplete (and its usage) of its own;
 * - no session is resumed, so none asks for a handle (sessionResumption): one resumed with anything of hers still going on no longer heard the user (0 of 6), and annai gives a fresh one the conversation's last lines (2026-12-22).
 */

/** @param {string} version */
const path = (version) => `/ws/google.ai.generativelanguage.${version}.GenerativeService.BidiGenerateContent`;
/** The tokens of one modality in a usage's details. @param {any} details @param {string} modality */
const of = (details, modality) => (Array.isArray(details) ? details : []).filter((d) => d?.modality === modality).reduce((n, d) => n + (Number(d.tokenCount) || 0), 0);
/** "12s", "1.5s" in ms. @param {unknown} t */
const ms = (t) => Math.round((Number.parseFloat(String(t ?? '')) || 0) * 1000);

/**
 * annai's usage from Gemini's: audio, and image and video, tokens apart, cached ones as cache reads, thinking counted in the output.
 * @param {any} u @returns {Record<string, number>}
 */
export function usageOf(u) {
  const audioIn = of(u.promptTokensDetails, 'AUDIO');
  const image = of(u.promptTokensDetails, 'IMAGE') + of(u.promptTokensDetails, 'VIDEO');
  const audioOut = of(u.responseTokensDetails, 'AUDIO');
  const cacheRead = Number(u.cachedContentTokenCount) || 0;
  const reasoning = Number(u.thoughtsTokenCount) || 0;
  return {
    input: Math.max(0, (Number(u.promptTokenCount) || 0) + (Number(u.toolUsePromptTokenCount) || 0) - audioIn - image - cacheRead),
    cacheRead, audioIn, ...(image ? { image } : {}),
    output: Math.max(0, (Number(u.responseTokenCount) || 0) - audioOut) + reasoning,
    reasoning, audioOut,
  };
}

/** @param {any} annai */
export function activate(annai) {
  const { base64 } = annai.helpers;
  return annai.providers.register({
    type: 'gemini-live',
    name: 'Gemini Live',
    realtime: true,
    made: true,
    // It answers the start and the end of each turn of the user's with a voiceActivity (measured 2026-12-23: the start in 0.03 to 1.01 s), which this emits as `echo`; a start behind a turn still going up may get none of its own, the two taken as one and answered at the second end.
    echoes: true,
    // apiVersion: v1alpha has proactive audio; voice: a prebuilt voice's name (Sulafat, the voice of Classic too, so Koe sounds the same in both; '' for Gemini's own); compression: a sliding
    // window, as Gemini bills the whole context every turn.
    // languageHints: the languages the user speaks, given to input transcription as hints (off: automatic detection).
    // heardLive: its input transcript streams in while the user speaks; with manual turns it came only after activityEnd, whole
    // (measured 2026-10-22, gemini-3.8-live), so a transcript that stops growing says nothing about a turn going on.
    tunables: { apiVersion: 'v1alpha', proactive: true, voice: 'Sulafat', compression: true, languageHints: true, heardLive: false },
    audio: { in: [{ format: 'pcm16', rate: 16000 }], out: [{ format: 'pcm16', rate: 24000 }] },
    /** @param {any} c */
    open: ({ endpoint, key, tunables }) => ({
      url: `${String(endpoint.baseUrl).replace(/^http/, 'ws').replace(/\/+$/, '')}${path(tunables.apiVersion)}${key ? `?key=${encodeURIComponent(key)}` : ''}`,
    }),
    /** @param {any} socket @param {any} c */
    attach(socket, { model, tunables: t, setup, emit }) {
      /** @param {any} m */
      const send = (m) => socket.send(JSON.stringify(m));
      /** @type {() => void} */
      let isReady = () => {};
      const ready = new Promise((resolve) => { isReady = () => resolve(undefined); });
      // Gemini ends a cut-off turn with a turnComplete of its own, right after interrupted: that turn has ended once already.
      let cut = false;
      // What it skips is noted once a session: at the first skip, not at each frame or chunk, which can come at audio rate.
      let skipped = false;
      const skip = (/** @type {number} */ bytes) => {
        if (skipped) return;
        skipped = true;
        annai.events?.append('sys', 'live.skipped', { bytes }).catch(() => {});
      };
      socket.on((/** @type {string | Uint8Array} */ d) => {
        /** @type {any} */
        let m;
        try {
          m = JSON.parse(typeof d === 'string' ? d : new TextDecoder().decode(d));
        } catch {
          // Not Gemini's JSON (a proxy's page, a cut frame): skipped and noted, never a crash that switches the plugin off.
          skip(typeof d === 'string' ? d.length : d.byteLength);
          return;
        }
        if (!m || typeof m !== 'object') return; // no object (a server's null) says nothing: passed over, as the other protocols do
        if (m.setupComplete) isReady();
        // Its answer to the start or the end of the user's words (real gemini-3.8-live, v1alpha and v1beta, 2026-12-23: {"type": "ACTIVITY_START" | "ACTIVITY_END", "audioOffset"}).
        if (m.voiceActivity) emit({ type: 'echo', edge: m.voiceActivity.type === 'ACTIVITY_END' ? 'end' : 'start' });
        const sc = m.serverContent;
        if (sc?.modelTurn) cut = false; // new audio: a new turn (transcripts can trail the cut one)
        for (const p of sc?.modelTurn?.parts ?? []) {
          if (!p?.inlineData?.data || !/^audio\//.test(p.inlineData.mimeType ?? '')) continue;
          /** @type {Uint8Array} */
          let pcm;
          try {
            pcm = base64.decode(p.inlineData.data);
          } catch {
            // Audio that isn't base64 (a cut or mangled chunk): skipped and noted like a bad frame, and the rest of the frame is read.
            skip(String(p.inlineData.data).length);
            continue;
          }
          emit({ type: 'audio', data: pcm });
        }
        if (sc?.inputTranscription?.text) emit({ type: 'heard', text: sc.inputTranscription.text, final: Boolean(sc.inputTranscription.finished) });
        if (sc?.outputTranscription?.text) emit({ type: 'said', text: sc.outputTranscription.text, final: Boolean(sc.outputTranscription.finished) });
        for (const f of m.toolCall?.functionCalls ?? []) emit({ type: 'tool', id: String(f.id ?? ''), name: String(f.name ?? ''), input: f.args ?? {} });
        if (sc?.generationComplete) emit({ type: 'made' });
        if (m.usageMetadata) emit({ type: 'usage', usage: usageOf(m.usageMetadata) });
        if (sc?.interrupted) emit({ type: 'turn', end: 'interrupted' });
        if (sc?.turnComplete && !cut && !sc.interrupted) emit({ type: 'turn', end: 'complete' });
        cut = sc?.interrupted ? !sc.turnComplete : cut && !sc?.turnComplete;
        if (m.goAway) emit({ type: 'goaway', ms: ms(m.goAway.timeLeft) });
      });
      // The user's languages as Gemini Live names them, once each, in order. Only when it names every one: a list missing a language
      // (Cantonese, whose zh-Hant is not its own) would bias the transcript against it.
      const codes = (setup.languages?.spoken ?? []).map((/** @type {any} */ l) => l?.live);
      const hints = t.languageHints === false || codes.some((/** @type {unknown} */ c) => !c) ? [] : [...new Set(codes)];
      send({
        setup: {
          model: `models/${model.providerId}`,
          generationConfig: { responseModalities: ['AUDIO'], ...(t.voice ? { speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: String(t.voice) } } } } : {}) },
          systemInstruction: { parts: [{ text: [setup.instructions, setup.context].filter(Boolean).join('\n\n') }] },
          ...(setup.tools.length ? { tools: [{ functionDeclarations: setup.tools.map((/** @type {any} */ x) => ({ name: x.name, description: x.description, parametersJsonSchema: x.input })) }] } : {}),
          realtimeInputConfig: { automaticActivityDetection: { disabled: true } },
          inputAudioTranscription: hints.length ? { languageCodes: hints } : {},
          outputAudioTranscription: {},
          ...(t.compression ? { contextWindowCompression: { slidingWindow: {} } } : {}),
          ...(t.proactive ? { proactivity: { proactiveAudio: true } } : {}),
        },
      });
      return {
        ready,
        audio: (/** @type {Uint8Array} */ chunk) => send({ realtimeInput: { audio: { data: base64.encode(chunk), mimeType: `audio/pcm;rate=${setup.audioIn.rate}` } } }),
        activity: (/** @type {'start' | 'end'} */ edge) => send({ realtimeInput: edge === 'start' ? { activityStart: {} } : { activityEnd: {} } }),
        // A text turn while Gemini makes a turn cuts it off: annai sends one then to cut in (a line they send, an urgent note) or over a reply their tap stopped; an append waits.
        text: (/** @type {string} */ text) => send({ clientContent: { turns: [{ role: 'user', parts: [{ text }] }], turnComplete: true } }),
        // A photo joins the conversation; the words or speech that follow ask about it.
        image: (/** @type {{ mediaType: string, data: string }} */ i) => send({ clientContent: { turns: [{ role: 'user', parts: [{ inlineData: { mimeType: i.mediaType, data: i.data } }] }], turnComplete: false } }),
        answer: (/** @type {string} */ id, /** @type {string} */ name, /** @type {string} */ result, /** @type {{ silent?: boolean }} */ o = {}) =>
          send({ toolResponse: { functionResponses: [{ id, name, response: { result }, ...(o.silent ? { scheduling: 'SILENT' } : {}) }] } }),
      };
    },
    // 1007 is a bad field or a bad key: the words tell them apart.
    classifyClose: (/** @type {number} */ code, /** @type {string} */ reason) => (/api key|permission/i.test(reason) ? 'auth' : code === 1007 ? 'bad-request' : null),
    /** @param {number} code @param {string} reason @param {any} t */
    reopen: (code, reason, t) => {
      if (code !== 1007) return null;
      // One field a try, twice in all: the hints, then the proactive audio (a model refusing both used to die on the second).
      if (/language_?codes/i.test(reason) && t.languageHints !== false) return { ...t, languageHints: false };
      return /proactivity/i.test(reason) && t.proactive ? { ...t, apiVersion: 'v1beta', proactive: false } : null;
    },
  });
}
