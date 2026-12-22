#!/bin/sh
# annai-release [commit]: unpacks a commit of the annai repository into its own release folder, writes the
# brotli forms of its shipped files beside them (scripts/build-release.mjs, the release's own copy; a
# commit older than that script is served as it is), switches the "current" link to it, restarts the site,
# the relay (whose waiting reminders are in /var/lib/annai-relay and survive) and a running trace sink, and
# keeps the last 5 releases. It stops before switching when an official plugin changed under a version already released.
# Before switching, the release goes up to Cloudflare too, from the same folder, once this machine names the file its token
# is in (README, "Deploying"); until then one line says it didn't.
# /usr/local/sbin/annai-release is a link to this file.
set -eu
REPO=/mnt/optane/work/annai
R=/mnt/klein/deploy/annai
c=$(git -C "$REPO" rev-parse --short "${1:-main}")
if [ ! -d "$R/releases/$c" ]; then
  rm -rf -- "${R:?}/releases/$c.tmp"
  mkdir -p "$R/releases/$c.tmp"
  git -C "$REPO" archive "$c" | tar -x -C "$R/releases/$c.tmp"
  if [ -f "$R/releases/$c.tmp/scripts/build-release.mjs" ]; then
    node "$R/releases/$c.tmp/scripts/build-release.mjs" "$R/releases/$c.tmp"
  fi
  # On the disk before it takes the name that says it is whole, and that name before "current" points at it: after
  # a crash, a file written in its last half minute can come back empty. A plain sync, since sync -f doesn't reach
  # the disks under a FUSE folder such as a mergerfs pool.
  sync
  mv -f -T "$R/releases/$c.tmp" "$R/releases/$c"
  sync
fi
# An official plugin whose files changed under a version already released would read as a changed copy on a phone that has
# it: such a release stops here, naming the plugins to give new versions (the release's own scripts/catalog-versions.mjs).
if [ -f "$R/releases/$c/scripts/catalog-versions.mjs" ] && [ -f "$R/current/catalog/plugins.json" ]; then
  node "$R/releases/$c/scripts/catalog-versions.mjs" "$R/current/catalog/plugins.json" "$R/releases/$c/catalog/plugins.json" \
    || { echo "annai.guide still serves $(basename "$(readlink "$R/current")"): give those plugins new versions, then release again" >&2; exit 1; }
fi
# Cloudflare gets the release before home does, so an upload that fails stops here with both as they were. Wrangler is Cloudflare's own
# tool, in the version scripts/wrangler/package-lock.json names, installed there when it isn't yet or that file is newer. Its token
# goes from its file into wrangler's environment alone; stdin is empty and its log file off, so it asks nothing and keeps nothing.
token=$(git -C "$REPO" config --type=path annai.cloudflareTokenFile || :)
if [ -z "$token" ]; then
  echo "Not uploaded to Cloudflare: this machine names no token for it (README, Deploying)"
else
  # An older release, from before these files (an undo), goes up with this checkout's.
  for f in wrangler.toml _redirects .assetsignore; do
    [ -f "$R/releases/$c/$f" ] || cp "$REPO/$f" "$R/releases/$c/$f"
  done
  [ -s "$token" ] || { echo "Nothing was switched: the file git config annai.cloudflareTokenFile names is missing or empty" >&2; exit 1; }
  (
    cd "$REPO/scripts/wrangler" \
      && { [ node_modules/.package-lock.json -nt package-lock.json ] || npm ci --ignore-scripts --no-audit --no-fund; } \
      && CLOUDFLARE_API_TOKEN=$(cat "$token") WRANGLER_WRITE_LOGS=false node_modules/.bin/wrangler deploy --config "$R/releases/$c/wrangler.toml" < /dev/null
  ) || { echo "The upload to Cloudflare failed: annai.guide still serves $(basename "$(readlink "$R/current")")" >&2; exit 1; }
fi
ln -sfn "releases/$c" "$R/current.new"
mv -f -T "$R/current.new" "$R/current"
# The new link and the old one's removal can sit on different disks of the pool: both on the disk before the
# services start, so a crash from here on leaves exactly one "current" (before, a disk could hold that for a minute).
sync
systemctl restart annai-site annai-relay
# The trace sink runs from the release too; a sink turned off stays off. The plugin sends again what a restart misses.
systemctl try-restart annai-trace
ls -1t "$R/releases" | tail -n +6 | while read -r d; do
  [ "$d" = "$c" ] || rm -rf -- "${R:?}/releases/${d:?}"
done
echo "annai.guide now serves $c"
