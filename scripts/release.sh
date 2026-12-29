#!/bin/sh
# annai-release [commit]: unpacks a commit of the annai repository into its own release folder, writes the
# brotli forms of its shipped files beside them (scripts/build-release.mjs, the release's own copy; a
# commit older than that script is served as it is), switches the "current" link to it, restarts the relay and the site, each
# unless it is disabled (the relay's waiting reminders, in the folder STATE, survive; going back to a release with no relay/way-back.mjs, it
# first stops the relay and runs the way back of the release being left: relay/README.md) and a running trace sink, and
# keeps the last 5 releases. It stops before switching when the release's stamps don't match its files (phones would not
# install it), when an official plugin changed under a version already released, and when that way back failed.
# annai.guide is served by Cloudflare; "current" is the copy at home, the way back. Before the switch the release goes up to Cloudflare
# from the same folder, once annai.guide was asked whether it still serves the release before, and after it annai.guide is asked for every
# file of the release. With no token file named (git config
# annai.cloudflareTokenFile; README, "Deploying") the site is released at home alone, and the release says so.
# With a small server named (git config annai.relayHost), the relay goes there too once home has the release, and is restarted there
# unless it is disabled there.
# Last, push.annai.guide is asked whether its relay works, wherever that is.
# Exits 0 when all that is done; 3 when the release is out but annai.guide wasn't seen to serve it, that server's relay not seen to restart
# with it, or push.annai.guide's not seen to work; with any other code it stopped before it was done, and says why (2 is tar's own, for a
# release it couldn't unpack).
# /usr/local/sbin/annai-release is a link to this file.
set -eu
REPO=/mnt/optane/work/annai
R=/mnt/klein/deploy/annai
# The relay's state folder, the StateDirectory of its unit (relay/README.md).
STATE=/var/lib/annai-relay
SITE=https://annai.guide
RELAY=https://push.annai.guide
# The relay's folder on the small server: its unit runs relay/serve.mjs there (relay/README.md).
RELAY_DIR=/srv/annai-relay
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
# sw.js takes only the files and pages shell.json names, so a release with a file edited after its stamp would install on no
# phone. The release's own scripts/stamp.mjs says so; a release from before that script is served as it is.
if [ -f "$R/releases/$c/scripts/stamp.mjs" ]; then
  node "$R/releases/$c/scripts/stamp.mjs" --check > /dev/null \
    || { echo "Nothing was switched: $c is not stamped. Run npm run stamp, commit, and release that commit." >&2; exit 1; }
fi
# An official plugin whose files changed under a version already released would read as a changed copy on a phone that has
# it: such a release stops here, naming the plugins to give new versions (the release's own scripts/catalog-versions.mjs).
if [ -f "$R/releases/$c/scripts/catalog-versions.mjs" ] && [ -f "$R/current/catalog/plugins.json" ]; then
  node "$R/releases/$c/scripts/catalog-versions.mjs" "$R/current/catalog/plugins.json" "$R/releases/$c/catalog/plugins.json" \
    || { echo "Nothing was switched: give those plugins new versions, then release again" >&2; exit 1; }
fi
# A release never starts a relay that is disabled, at home or on the small server (below): whoever disabled it may have taken what
# waits to another machine, and two relays would send each reminder twice. So: whether one of home's units is left alone, the site's
# too: only a disabled one, and then it is said. Any other answer of systemctl's, an error among them, goes on to restart or start it,
# which fails aloud if it can't.
left_alone() { [ "$(systemctl is-enabled "$1")" = disabled ] && echo "$1 is disabled at home: not restarted"; }
# A release with no relay/way-back.mjs reads only relay.json and would start with no reminder waiting: the release being left, if
# it has a way back, writes them there first, with the relay stopped.
if [ ! -f "$R/releases/$c/relay/way-back.mjs" ] && [ -f "$R/current/relay/way-back.mjs" ] && [ -d "$STATE/relay.json.d" ]; then
  echo "$c has no relay/way-back.mjs: stopping the relay to put the reminders waiting back into relay.json, with the way back of the release being left"
  # However this release ends before its restart, the relay starts again (unless it is disabled, as at the restart), from the release home
  # then serves. dash runs no EXIT trap for a signal it doesn't catch, so Ctrl-C and the like are made exits.
  trap 'left_alone annai-relay || { systemctl start annai-relay; echo "The relay is started again" >&2; }' EXIT
  trap 'exit 1' INT TERM HUP
  systemctl stop annai-relay
  node "$R/current/relay/way-back.mjs" "$STATE" || {
    printf '%s\n' "Nothing was switched: the way back failed, as said above. Run these two where $STATE can be written, then release $c again:" \
      "  systemctl stop annai-relay" "  node $R/current/relay/way-back.mjs $STATE" >&2
    exit 1
  }
fi
# This checkout's check, told a release's folder, for every release: an older one's own check may name nobody, or not be there.
check=$REPO/scripts/check-site.mjs
# What annai.guide served before the upload, when that was no release this one knows: said again at the end.
differed=
# Whether annai.guide serves the release in a folder, every answer Cloudflare's; looked at again after each wait named, until it does. The last
# look's words are in $said and its exit code in $code (124: a look that hung, cut at 60 s; the slowest seen took 28 s, check-site.mjs).
look() {
  folder=$1
  shift
  for wait in "$@" 0; do
    code=0
    said=$(timeout 60 node "$check" "$SITE" "$folder" 2>&1) || code=$?
    [ "$code" -ne 124 ] || said="$SITE didn't answer for every file within 60 seconds"
    case "$code $said" in
      "0 "*"(answered by cloudflare)"*) return 0 ;;
    esac
    sleep "$wait"
  done
  return 1
}
# Cloudflare gets the release before home does, so an upload that fails stops here with home as it was (Cloudflare may already have
# the new one). Wrangler is Cloudflare's own tool, in the version scripts/wrangler/package-lock.json names, installed there when it
# isn't yet or that file is newer. Its token goes from its file into wrangler's environment alone; stdin is empty and its log file
# off, so it asks nothing and keeps nothing.
# git config exits 1 for a setting that isn't there, and only that means no token is named: any other failure stops the release.
token_file=$(git -C "$REPO" config --type=path annai.cloudflareTokenFile) || [ $? -eq 1 ]
relay_host=$(git -C "$REPO" config annai.relayHost) || [ $? -eq 1 ]
if [ -z "$token_file" ]; then
  echo "Not uploaded to Cloudflare: this machine names no token for it (README, Deploying)"
else
  # The file holds the token and nothing else: given more, wrangler prints all of it in an error. It is judged before anything is
  # copied, so a refused one leaves the release's folder as it was, and read from the folder the release was started in.
  [ -f "$token_file" ] && [ "$(wc -w < "$token_file")" -eq 1 ] \
    || { echo "Nothing was switched: git config annai.cloudflareTokenFile must give the full path of a file that holds the token and nothing else" >&2; exit 1; }
  cf_token=$(tr -d '[:space:]' < "$token_file")
  # An older release, from before these files (an undo), goes up with this checkout's.
  for f in wrangler.toml _redirects .assetsignore; do
    [ -f "$R/releases/$c/$f" ] || cp "$REPO/$f" "$R/releases/$c/$f"
  done
  # Until now annai.guide served what home does, or $c already (an upload that failed after Cloudflare took it). Anything else is said here and
  # again at the end, and the release goes on, as it puts the site right. So it does when nothing could be learned (no network, a name that
  # leads home), after a second look 5 seconds later.
  old=$(basename "$(readlink "$R/current")")
  if [ -f "$R/current/shell.json" ] && ! look "$R/current" 5; then
    case "$code $said" in
      "1 "*"(answered by cloudflare)"*)
        before=$said
        look "$R/releases/$c" || {
          printf '%s\n' "$before" >&2
          differed="annai.guide did not serve $old before this upload, as listed above. If no release of yours explains it (one at home alone, or an upload that failed, say), make a new token for Cloudflare and see who can sign in there."
          echo "$differed" >&2
        } ;;
      *) echo "What annai.guide served before this upload was not checked, and the release goes on: $(printf '%s\n' "$said" | tail -n 1)" >&2 ;;
    esac
  fi
  (
    cd "$REPO/scripts/wrangler" \
      && { [ node_modules/.package-lock.json -nt package-lock.json ] || npm ci --ignore-scripts --no-audit --no-fund; } \
      && CLOUDFLARE_API_TOKEN=$cf_token WRANGLER_WRITE_LOGS=false node_modules/.bin/wrangler deploy --config "$R/releases/$c/wrangler.toml" < /dev/null
  ) || {
    echo "The upload to Cloudflare failed. Home still serves $old; Cloudflare may already have $c: release again, or release $old to put both back." >&2
    echo "To release without Cloudflare (it keeps what it has): git -C $REPO config --unset annai.cloudflareTokenFile" >&2
    echo "To upload again afterwards: git -C $REPO config annai.cloudflareTokenFile '$token_file'" >&2
    exit 1
  }
fi
ln -sfn "releases/$c" "$R/current.new"
mv -f -T "$R/current.new" "$R/current"
# The new link and the old one's removal can sit on different disks of the pool: both on the disk before the
# services start, so a crash from here on leaves exactly one "current" (before, a disk could hold that for a minute).
sync
# Not try-restart: the way back above has stopped a relay that must run again. The relay first, so that a site that won't restart doesn't
# leave it on the old code.
for s in annai-relay annai-site; do left_alone "$s" || systemctl restart "$s"; done
trap - EXIT INT TERM HUP
# The trace sink runs from the release too; a sink turned off stays off. The plugin sends again what a restart misses.
systemctl try-restart annai-trace
ls -1t "$R/releases" | tail -n +6 | while read -r d; do
  [ "$d" = "$c" ] || rm -rf -- "${R:?}/releases/${d:?}"
done
end=0
# The small server's relay, whether it changed or not, so nothing has to be compared here. rsync compares bytes (-c), not size and time:
# git archive gives every file its commit's time, which two commits can share. It puts the new files in place only once all have arrived,
# and deletes only after that, so a copy cut short changes nothing that runs there. A release without the way back can't read the
# reminders kept there.
if [ -n "$relay_host" ] && [ ! -f "$R/releases/$c/relay/way-back.mjs" ]; then
  echo "$c has no relay/way-back.mjs: the relay on $relay_host stays as it is"
elif [ -n "$relay_host" ]; then
  # ssh asks nothing, and gives up a server that doesn't answer within 10 s, or once connected to three questions 10 s apart. It opens a
  # connection of its own: one that another ssh shares can hold this one's output open after its end.
  via="ssh -o BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=10 -o ControlPath=none"
  if ! rsync -ac --delete-after --delay-updates --timeout=20 -e "$via" "$R/releases/$c/relay" "$R/releases/$c/package.json" "$relay_host:$RELAY_DIR/"; then
    end=3
    echo "The relay was not copied whole to $relay_host, and was not restarted there. To try again, release $c again." >&2
  # A disabled relay is left alone there as at home (left_alone, above). Anything else is restarted, so a unit that isn't there fails aloud.
  elif ! $via -n "$relay_host" "sync && if [ \"\$(systemctl is-enabled annai-relay)\" = disabled ]; then echo 'annai-relay is disabled there: not restarted'; else systemctl restart annai-relay; fi"; then
    end=3
    echo "The relay was copied to $relay_host, but not seen to restart there: it may run $c's, the one it had, or not run at all. Look: ssh $relay_host systemctl status annai-relay. To try again, release $c again." >&2
  else
    echo "The relay on $relay_host now has $c's"
  fi
fi
if [ -z "$token_file" ]; then
  echo "Home now serves $c. annai.guide keeps what Cloudflare has, as long as it points there."
  both="Home serves $c"
else
  both="Cloudflare took the upload and home serves $c"
  # Looked at again, with a minute of waits in all between looks of about 2 s each (check-site.mjs), until every answer is Cloudflare's and
  # right. One of its locations can serve the release before for some seconds after an upload (seen 2026-12-22); 99% of such changes reach
  # every machine of theirs in 2.29 s (blog.cloudflare.com, "Details of the Cloudflare outage on July 2, 2019"), so what differs after a
  # minute is no delay. And a resolver can give out annai.guide's old address once more after its time is up, and only then ask for the new
  # one (seen the same day).
  echo "Asking annai.guide for $c, up to about a minute"
  if look "$R/releases/$c" 5 10 15 30; then
    printf '%s\n' "$said"
    echo "annai.guide now serves $c, checked"
  else
    end=3
    printf '%s\n' "$said" >&2
    # The command to look again ends its line: a full stop after the folder would be read as part of its name.
    case "$code $said" in
      "1 "*"(answered by cloudflare)"*)
        echo "annai.guide still differs from $c a minute after the upload, as listed above. $both: nothing was undone." >&2
        echo "Look again: node $check $SITE $folder" >&2
        echo "If it still differs, release $c again, or an earlier release to put both back." >&2 ;;
      *)
        echo "What Cloudflare serves was not checked: the look above doesn't say that every answer was Cloudflare's. $both." >&2
        echo "Look again later: node $check $SITE $folder" >&2 ;;
    esac
  fi
fi
# The relay travellers use, whatever the site did and wherever its address leads. A second look 5 seconds later, as before the upload: one
# lost answer is no fault, and the relay may still be starting.
for wait in 5 0; do
  code=0
  said=$(node "$REPO/scripts/check-relay.mjs" "$RELAY" 2>&1) || code=$?
  [ "$code" -ne 0 ] || break
  sleep "$wait"
done
case $code in
  0) printf '%s\n' "$said" "The relay at $RELAY passed its check" ;;
  # As for the site, only a wrong answer is a failure: else the look could not be made, and says no more.
  1)
    end=3
    printf '%s\n' "$said" "The relay at $RELAY did not pass its check, as said above. $both: nothing was undone." \
      "Look again: node $REPO/scripts/check-relay.mjs $RELAY" \
      "If it still doesn't pass, release $c again, or an earlier release." >&2 ;;
  *)
    end=3
    printf '%s\n' "$said" "The relay at $RELAY was not checked, as said above. $both." \
      "Look again later: node $REPO/scripts/check-relay.mjs $RELAY" >&2 ;;
esac
[ -z "$differed" ] || echo "$differed" >&2
exit "$end"
