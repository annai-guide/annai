/**
 * A test plugin (boundary-next): tools that fail in a real browser as a weak link does, and one that fails for its own bug. closed_port asks a port
 * nothing listens on through the browser's own fetch (the engine's sentence for a refused request); broken_image rejects with an image's error
 * event (img.onerror = reject); this_fetch calls a fetch its tool doesn't have (a bug whose words name fetch).
 * @param {any} annai
 */
export function activate(annai) {
  const tool = (/** @type {string} */ name, /** @type {Function} */ run) => annai.tools.register({ name, description: `It fails: ${name}.`, input: { type: 'object' }, run });
  const offs = [
    tool('closed_port', () => fetch('http://127.0.0.1:9/').then(() => 'It answered.')),
    tool('broken_image', () => new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve('It loaded.');
      img.onerror = reject;
      img.src = '/no-such-picture.png';
    })),
    tool('this_fetch', /** @this {any} */ function () { return this.fetch('/x'); }),
  ];
  return () => offs.forEach((off) => off());
}
