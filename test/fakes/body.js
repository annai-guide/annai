import { gunzipSync } from 'node:zlib';

/**
 * A request's body as a provider reads it: annai sends the ones at its listed addresses gzipped (src/core/llm/call.js post), and says so in the
 * header. @param {any} init what fetch was given @returns {string}
 */
export const bodyText = (init) => (init.headers?.['content-encoding'] === 'gzip' ? gunzipSync(init.body).toString() : String(init.body));
