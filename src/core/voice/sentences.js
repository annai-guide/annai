/**
 * Sentences as they stream in (spec §10.1). The text of speak arrives a piece at a time, read from
 * the tool call's half-finished arguments; Intl.Segmenter finds where sentences end. The segments
 * before the last one that holds a letter are complete (text so far ending "Hwy. 1" looks like two),
 * the rest once the text is. A rest longer than LONG with no end in sight is cut after its last
 * comma, so speaking can start sooner.
 */
export const LONG = 220;

export class Sentences {
  /** @type {Intl.Segmenter} */
  #segmenter;
  /** How much of the text has been handed out. */
  #taken = 0;

  /** @param {string} [locale] */
  constructor(locale) {
    try {
      this.#segmenter = new Intl.Segmenter(locale || undefined, { granularity: 'sentence' });
    } catch {
      this.#segmenter = new Intl.Segmenter(undefined, { granularity: 'sentence' });
    }
  }

  /**
   * The sentences complete in the text so far that weren't handed out yet.
   * @param {string} text all of the text so far @param {boolean} [final] the text is complete
   * @returns {string[]}
   */
  take(text, final = false) {
    const rest = String(text ?? '').slice(this.#taken);
    const parts = [...this.#segmenter.segment(rest)].map((s) => s.segment);
    /** @type {string[]} */
    const out = [];
    const complete = final ? parts.length : Math.max(0, parts.findLastIndex((p) => /\p{L}/u.test(p)));
    for (let i = 0; i < complete; i++) {
      this.#taken += parts[i].length;
      if (parts[i].trim()) out.push(parts[i].trim());
    }
    const last = final ? '' : parts.slice(complete).join('');
    if (last.length > LONG) {
      const cut = Math.max(last.lastIndexOf(', ', LONG), last.lastIndexOf('; ', LONG));
      if (cut > 40) {
        this.#taken += cut + 1;
        out.push(last.slice(0, cut + 1).trim());
      }
    }
    return out;
  }
}
