/**
 * The package the install screen shows: read and checked, not yet stored (hash routes can't carry
 * files). It stays until it is installed or the user cancels. back: the Add screen it was picked on.
 * @typedef {{ files: Map<string, Uint8Array>, pkg: any, from: { source: 'file', file: string } | { source: 'url', url: string, sentFrom?: string[] }, back?: string }} PendingPackage
 *   sentFrom: the other sites its address passed annai on to (fetchPackage)
 */
/** @type {PendingPackage | null} */
let pending = null;

/** @param {PendingPackage | null} p */
export function setPendingPackage(p) {
  pending = p;
}

export function pendingPackage() {
  return pending;
}
