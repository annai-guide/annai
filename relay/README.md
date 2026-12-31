# annai's push relay

Reminders reach a closed annai as notifications through this relay (spec §11.6). annai encrypts
each reminder on the phone (RFC 8291) and pads it to one size; the relay keeps it until its time,
sends it to the phone's push service (Apple's, Google's, Mozilla's or Microsoft's) signed with its
VAPID key (RFC 8292), and deletes it. It learns only the phone's push endpoint, when each reminder
is due, and how many there are; and it counts requests by the address they come from, which it holds
in memory for that count and never writes down. It keeps no logs.

It is a Cloudflare Worker with one Durable Object per push subscription: the object keeps that
phone's reminders and wakes with its alarm at the next one's time. It has no dependencies.

- `GET /v1/vapid`: the relay's public key, which phones subscribe with.
- `POST /v1/schedule`: a reminder, `Authorization: Bearer <cancel token>` and JSON `{ endpoint, key, sendAt, ttl?, urgency?, payload, id? }`. Answers `201 { id, sendAt }`. A reminder due now is sent in the same request: `201 { id, sendAt, sent: true }`, or 410 when the phone's subscription no longer exists. Once a reminder is sent, in its own request or at its time, its id and token are remembered for 5 minutes after, so the same request sent again (its answer lost on the way) answers the same and sends nothing. `endpoint` is the browser's `PushSubscription.endpoint` as it is: written another way, it is refused.
- `DELETE /v1/schedule/:id`, with the same `Authorization`. Answers 204, or 404 when no such reminder waits: `missing`, or `unconfirmed` for a phone no notification has got through to (or none since its push service said it is gone). At `unconfirmed`, while others still wait, annai sends another "notifications are on" and then every reminder anew.

Limits:
- an encrypted reminder: up to 4 KB;
- 200 waiting per phone, up to 30 days ahead;
- until a phone has had one notification through the relay, it may keep only 3 reminders, due within
  10 minutes (annai sends a "notifications are on" one first);
- a reminder whose push service is busy, down or not found is tried again with growing waits: for an
  hour after its time (10 tries), or, until the phone has had one, for 10 minutes (5 tries; annai
  sends another "notifications are on" when a later reminder needs it). A phone its push service says
  is gone is forgotten at once, with all that waits for it;
- from one address (an IPv6 address counts by its /64): 60 requests a minute on Cloudflare, which holds what one address gets
  through to 86,400 a day, under the Free plan's 100,000; 300 requests a minute in Node (`serve.mjs`);
- a request body of 8 KB, read no further.

Errors are `{ error, message }`.

**What annai asks of it.** annai keeps at most 150 of a phone's reminders here, the nearest. A day of
travel makes about a dozen requests (annai's sample drive, 9:30 hours with live mode on: 12). The most
one change makes is 300, when all 150 are called off and sent anew (the language changed): at once in
Node, over 5 minutes at Cloudflare's 60 a minute. For a subscription with a new address annai calls
nothing off, as the push service refuses what is sent to the one before: the 150 are only sent anew.

**The most it holds.** One of annai's reminders takes 4.8 KB, the largest the relay accepts 8 KB. A
phone holds at most 200 (1.6 MB) for up to 30 days, and the relay remembers that it received one for
60 days after the last.

## Deploy it to your Cloudflare account

You need a Cloudflare account (the Free plan is enough for your own phones; see Costs) and Node 22 or later. These steps run
wrangler, Cloudflare's tool, with `npx`; it isn't one of annai's dependencies.

1. **Sign in**, from this folder (`relay/`):

   ```bash
   cd relay
   npx wrangler@4 login
   ```

2. **The address.** `wrangler.toml` names none: you set it once, and a deploy leaves it as it is.
   - With a domain whose DNS is on Cloudflare (added to your account, whatever the registrar): after
     step 3, in Cloudflare's dashboard, Workers & Pages → `annai-push` → Settings → Domains & Routes →
     Add → Custom Domain, such as `push.annai.example`.
   - Without one: set `workers_dev = true` in `wrangler.toml` before step 3. The relay is then at
     `https://annai-push.<your-subdomain>.workers.dev` (wrangler prints it).

   In annai, enter it under Settings → Notifications → Relay address.

3. **Deploy.** The first deploy also creates the Durable Object class (the `v1` migration):

   ```bash
   npx wrangler@4 deploy
   ```

4. **The VAPID key.** Make a key pair and give it to Cloudflare as a secret in one step, so the
   private key is never written to a file:

   ```bash
   node keys.mjs | npx wrangler@4 secret put VAPID_KEY
   ```

   It prints the public key. Until this step, the relay answers 503 "has no VAPID key yet".

5. **Check it:**

   ```bash
   node ../scripts/check-relay.mjs https://push.annai.example
   ```

   It asks for the key, has the relay keep a made-up reminder and calls it off (nothing is sent), and
   says what is wrong, or that all of it works, with the key. Compare that key with the one step 4 printed.

6. **annai's address.** `ORIGINS` in `wrangler.toml` is `https://annai.guide`. If you serve annai
   from somewhere else, put that address there (comma-separated for several) and deploy again.

### The rate limit

`wrangler.toml` declares Cloudflare's rate-limit binding (`[[ratelimits]]`, which needs Wrangler 4.36
or later). It counts about right, not exactly, and at each Cloudflare location apart. If your account can't have it, the relay still limits each address itself, counted in
each Worker instance rather than at each Cloudflare location: it never runs without a limit.

### Changing the key

Put a new one with step 4. Phones subscribed with the old key are told so the next time annai
sends them a reminder (409 "key"), and subscribe again by themselves. What already waits at the
relay comes again only at the phone's next new reminder or test. Nothing else is needed, so there
is no need to keep a copy of the key.

### Costs

Read on Cloudflare's pages on 2026-12-24: [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)
and [limits](https://developers.cloudflare.com/workers/platform/limits/),
[Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/),
[rate limiting rules](https://developers.cloudflare.com/waf/rate-limiting-rules/). Counted by those pages' rules:

| | Worker requests | Durable Object requests | rows written | rows read | duration (GB-s) |
| --- | --- | --- | --- | --- | --- |
| a reminder, sent at its time | 1 | 3 (kept, sent, its id forgotten 5 minutes later) | 10 | about 5 for each the phone has waiting | 0.128 a second busy |
| a reminder, called off | 3 | 2 | 6 | about 2 for each the phone has waiting | 0.128 a second busy |
| a request over the limit (429) | 1 | 0 | 0 | 0 | 0 |
| **Free plan**, for the whole account | 100,000 a day | 100,000 a day | 100,000 a day | 5 million a day | 13,000 a day |
| **Paid plan**, included | 10 million a month | 1 million a month | 50 million a month | 25 billion a month | 400,000 a month |
| **Paid plan**, each million more | $0.30 | $0.15 | $1.00 | $0.001 | $12.50 |

A Durable Object is billed, at 128 MB, for the time it is busy: while it answers, and while a send
waits for its push service (at most 15 s a try). The browser's own question before a request (a CORS
preflight) is a Worker request too: before every cancel, whose address is new each time (counted
above), and now and then before the others.

- **The Free plan is enough for your own phones.** Its caps are reached at about 10,000 reminders a
  day, all phones together (rows written), or about 6,600 when each phone has 150 waiting (rows read).
  Past any cap, the relay stops for every phone until 00:00 UTC, and a reminder due meanwhile comes late
  or not at all. Cloudflare bills nothing.
- **A relay for many people needs the Workers Paid plan**, $5 a month for the account, with no daily
  caps. It stores 5 GB, then $0.20 a GB each month.
- **A rule in front of it.** A request over the limit still counts as a Worker request. One of
  Cloudflare's rate limiting rules, which run before the Worker, can block it there (a domain on the
  Free plan has one rule, with a period and a block of 10 seconds): URI path starts with `/v1/`,
  counted by IP, over 200 requests in 10 seconds, block. annai stays under it: 60 requests, and the
  browser's question before each, are 120.
- **An e-mail alert, not a spending limit.** Past a
  [spending limit](https://developers.cloudflare.com/durable-objects/platform/spend-management/),
  Cloudflare stops the relay for every phone, and deletes alarms more than 7 days overdue.

### Self-hosting

Change `name` and `ORIGINS`, and `VAPID_SUBJECT` to a URL or `mailto:` address of yours.
Apple refuses a subject that is neither, and has been seen refusing `mailto:` addresses at
`localhost`.

## Run it on a machine of your own

`serve.mjs` runs the same code in Node, with no dependencies. With `--data relay.json`, what waits for
each phone is written to a file of its own in the folder `relay.json.d` before each answer, and comes
back when the relay starts again; the file goes once the relay keeps nothing for that phone (it remembers for 60 days that a
notification got through). A file
holds each reminder's ciphertext, endpoint, time and cancel token, and only its owner can read it. A phone's file that can't be
read (a disk error) is renamed with `.unreadable` after it, for you to delete; the log says so, and the other phones' reminders
go on. (Until December 2026 `relay.json`
itself held every phone's; the first start takes it over.) A reminder that came due while the relay was
down is sent when it starts, if it is less than an hour late, and dropped after that, so the machine and
its connection must be up when reminders are due.

The limits above apply, and one more: 3,000 requests a day from one address, since here every phone's
reminders share the machine's memory. That is a whole list of 150 called off and sent anew ten times. It
is counted in memory, so a restart starts it anew.

```bash
node relay/serve.mjs --port 18011 --origin https://annai.example \
  --data /var/lib/annai-relay/relay.json --keys /var/lib/annai-relay/vapid.json --subject https://annai.example
```

Put it behind an HTTPS reverse proxy on the same machine. The proxy must add the client's address as
the **last** `X-Forwarded-For` entry: frp's `http` and `https2http` proxies do, and so does nginx with
`proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for`. The relay believes that header only
from a connection on the same machine, and counts its limit by that last entry; anything a client
wrote before it is ignored.

A systemd unit that runs it as a user of its own, with its state in `/var/lib/annai-relay`:

```ini
[Unit]
Description=annai push relay
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=/usr/bin/node /srv/annai/current/relay/serve.mjs --port 18011 --origin https://annai.example --data /var/lib/annai-relay/relay.json --keys /var/lib/annai-relay/vapid.json --subject https://annai.example
DynamicUser=yes
StateDirectory=annai-relay
StateDirectoryMode=0700
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
Restart=always
RestartSec=2

[Install]
WantedBy=multi-user.target
```

### On a small server, with each release

`scripts/release.sh` brings the relay to a small server with every release of annai, once `git config annai.relayHost`
names that server as `ssh` reaches it (a host of your ssh settings, or `root@server.example`). The server needs:

- Node 22 or later, `rsync`, and an ssh key of the releasing machine's that lets it in without a question, as root;
- the folder `/srv/annai-relay`, empty at first. A release copies `relay/` and `package.json` into it, and puts the new
  files in place only once all of them have arrived;
- the unit above, named `annai-relay`, which starts `/srv/annai-relay/relay/serve.mjs`. Once the first release has brought
  the code, `systemctl enable --now annai-relay`; each later release restarts it.

A release never starts a relay that is disabled, at home or on the server: disabling one is enough to keep it off.

**Moving the relay to another machine.** Copy nothing: each reminder stays at the relay it was handed to, and that one sends it.

1. Start the new relay with a key of its own (it makes one at its first start; with the old relay's key, while both run, each
   reminder still waiting would ring twice), and check it at an address of its own (`node scripts/check-relay.mjs <address>`).
2. When nothing waits at the old one, point the relay's name at the new one. Nothing waits when, as root,
   `grep -l '"m:' /var/lib/private/annai-relay/relay.json.d/*.json` names no file (that path is the one of the unit above; a phone's
   file itself stays for up to 60 days after its last notification).
3. Leave the old one on for 30 days, the furthest ahead a reminder can be. The way back is the name again; leave the new one on
   too, as it sends what it was given.

At its next reminder, or the next one it calls off while others wait, a phone finds the new key, subscribes again by itself (one
more notification that they are on), and hands the new relay every reminder. Why step 2 waits for a moment with nothing waiting: the
last one a phone has waiting, called off after the change, still comes from the old relay; and a phone whose annai is closed while it
subscribes again has its reminders at neither relay until annai is opened.

### Going back to an older release

A relay reads what a newer one stored. So whatever a release stores, every release one may still go back to must be able to
read: a new field is one they can ignore, and a new form is written only once all of them read it.

A release with no `way-back.mjs` reads only `relay.json`: started on a newer release's folder it has none of the reminders
waiting, while the phones still count on them. `scripts/release.sh`, which releases annai.guide and its copy at home, does
steps 1 and 2 by itself at home before such a release, and switches nothing when the way back fails; the relay on a small
server it leaves as it is. By hand, before switching to one:

1. stop the relay;
2. from the release you are leaving, run `node relay/way-back.mjs /var/lib/annai-relay` (the folder that holds
   `relay.json.d`), as root or as the relay's own user. It joins the phones' files into `relay.json` and sets the folder aside;
3. once it has printed its counts, switch to the older release and start it. If it was cut off, run it again;
4. once that one runs well, delete the folder set aside, `relay.json.d.before-way-back-…`.

If the older release was started without this, stop it and run step 2 with the newer release's `way-back.mjs`: what the
older one has kept in `relay.json` since stays. A phone that is in both keeps what `relay.json` says of it.

## A device test before deploying

`serve.mjs` runs the same code in Node; without `--data`, with the reminders in memory (a restart forgets them). Its
VAPID key is a file only you can read, by default `~/.config/annai-relay/vapid.json`, so phones stay
subscribed across restarts. Phones need it over https; on a tailnet, `tailscale serve` gives that:

```bash
node relay/serve.mjs --port 8796 --origin https://your-machine.your-tailnet.ts.net:8792
tailscale serve --bg --https=8797 http://127.0.0.1:8796
```

`--origin` is the address annai is served from (more than one `--origin` is fine). Then in annai on
the phone: Settings → Notifications → Relay address `https://your-machine.your-tailnet.ts.net:8797`,
Save, and turn notifications on. The machine must reach the internet: it sends to Apple's and
Google's push services. Ports 8765 and 8790–8792 are refused (annai's own).
