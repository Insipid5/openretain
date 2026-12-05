# Operations

Scheduled jobs, backups, restores, secret rotation and the emergency brake for a self-hosted OpenRetain. Every recipe
below is the one the tests run: `tests/jobs.integration.test.ts`, `scripts/backup-restore-check.mjs` (Postgres, in CI),
`tests/backup-restore.test.ts` (embedded database), `tests/secret-rotation.test.ts`, `tests/links.integration.test.ts`
and `tests/safety.integration.test.ts`.

- [Scheduled jobs](#scheduled-jobs)
- [Backups](#backups)
- [Restoring](#restoring)
- [Rotating secrets](#rotating-secrets)
- [Emergency rollback](#emergency-rollback)
- [Upgrading and rolling back a release](#upgrading-and-rolling-back-a-release)

## Scheduled jobs

`POST /api/cron` with `Authorization: Bearer $CRON_SECRET`, every hour, runs the jobs in this order: Stripe customer
import, recovery emails, lifecycle emails, weekly digest, alerts, outgoing webhook retries, then log pruning (and the
secret re-encryption during an `APP_SECRET` rotation).

- **One run at a time.** A run takes a lease (a row in `job_locks`) and renews it after each job. A call that arrives
  while another run holds it does nothing and answers `200` with `"skipped": true`, so a slow run and the next tick, or
  two schedulers pointed at the same install, never send an email twice. A run that crashes leaves its lease to expire
  after 15 minutes; the next call then takes it over. Tested with two runs at once on PGlite and on Postgres.
- **A failing job does not stop the others.** Each job is timed and recorded in `job_runs` (kept 30 days). A job that
  throws is recorded with its error, the jobs after it still run, and the call answers `500` with the failed jobs listed,
  so the scheduler (GitHub Actions, Railway cron, a crontab with `curl --fail`) shows the failure.
- **Seeing it.** Data health has a *Scheduled jobs* panel: each job's last run, how long it took, and its runs and
  failures in the last 24 hours. Its setup check turns red when a job failed and amber when one is late.
- **Being alerted when the scheduler stops.** A stopped scheduler cannot report itself, so point an uptime monitor
  (UptimeRobot, Better Stack, Healthchecks.io or your own) at `GET /api/health/jobs`. It answers `200` while every job
  ran in the last `JOB_STALE_HOURS` hours (default `3`) and its last run succeeded, and `503` when a job is late, failing
  or never ran, or `CRON_SECRET` is not set. It shows job names, states and times only: no error text and no customer
  data. Keep `/api/health` for the container's liveness check; it does not look at the jobs.

## Backups

A backup is two things: **the database** and **`APP_SECRET`**. Stripe keys, webhook secrets, mail keys and 2FA secrets
are stored encrypted with `APP_SECRET`; a database restored without it still works for everything else, but those
secrets have to be saved again. Keep `APP_SECRET` in your password manager or secret store, apart from the database
dumps, and keep the dumps as private as the database (they hold customer emails and the audit log).

### Postgres (`DATABASE_URL` set)

One compressed dump, in Postgres's own format:

```sh
pg_dump --format=custom --no-owner --no-privileges --file openretain-$(date +%F).dump "$DATABASE_URL"
```

With the bundled `docker-compose.yml`:

```sh
docker compose exec -T db pg_dump -U app --format=custom --no-owner app > openretain-$(date +%F).dump
```

Run it daily from cron or your host's scheduler, and keep a week or more. Managed Postgres (Railway, Neon, Supabase,
RDS) has its own backups too; a `pg_dump` now and then is still worth having, because it restores anywhere.

Use `pg_dump` and `pg_restore` of the **same major version as the server** (the bundled compose file runs Postgres 17;
`docker compose exec db pg_dump` above uses the server's own tools). A newer `pg_dump` writes settings an older server
refuses on restore: a dump from `pg_dump` 17 fails on Postgres 16 with `unrecognized configuration parameter
"transaction_timeout"`. On Debian and Ubuntu the tools of each version are in `/usr/lib/postgresql/<major>/bin`
(package `postgresql-client-<major>` from the PostgreSQL apt repository).

### Embedded database (no `DATABASE_URL`)

The embedded database is a folder: `DATA_DIR/db` (`/data/db` in the Docker image; `DATA_DIR/demo-db` in demo mode).
Stop the app, archive the folder, start the app:

```sh
docker compose stop app            # or stop the process: the embedded database is used by one process only
tar -czf openretain-$(date +%F).tar.gz -C /path/to/DATA_DIR db
docker compose start app
```

Do not copy the folder while the app runs: the copy can be torn. The stop is a few seconds; run it at a quiet hour.
If you need backups without stopping, move to Postgres (set `DATABASE_URL`; see [environment.md](environment.md)).

## Restoring

### Postgres

Into an empty database (a new one, or after `dropdb` / `createdb`), with the app stopped:

```sh
createdb openretain_restored
pg_restore --no-owner --no-privileges --exit-on-error --dbname "postgres://…/openretain_restored" openretain-2026-12-01.dump
```

Point `DATABASE_URL` at it, set the same `APP_SECRET`, start the app. Migrations newer than the dump run at startup.

To check a backup without touching production, restore it into a scratch database and compare every table's rows:

```sh
node scripts/backup-restore-check.mjs "$DATABASE_URL"
```

It runs `pg_dump`, restores into `<db>_restore_check_<pid>` on the same server, prints each table's row count before
and after, and drops the scratch database. It needs the right to create a database. It uses the client tools of the
server's major version (`PG_BIN`, else `/usr/lib/postgresql/<major>/bin` when present, else `PATH`) and stops with a
clear message if the ones it finds are of another version. CI runs it on every push, on Postgres 16 with the
version 16 client tools.

### Embedded database

With the app stopped:

```sh
mv /path/to/DATA_DIR/db /path/to/DATA_DIR/db.before-restore
tar -xzf openretain-2026-12-01.tar.gz -C /path/to/DATA_DIR
```

Start the app with the same `APP_SECRET`. `tests/backup-restore.test.ts` runs exactly this round trip (tar, untar,
open, compare rows and migrations).

### After any restore

- Stripe keeps sending events while you restore. Events Stripe could not deliver are retried by Stripe for up to three
  days, and OpenRetain ignores ones it already has, so nothing is applied twice. For a longer gap, use **Sync now** on
  Data health: it imports every customer and subscription again.
- Cancel sessions started after the backup are gone; customers who were mid-flow start again from their app.

## Rotating secrets

| Secret | Where it lives | How to rotate | During the change |
|:---|:---|:---|:---|
| `APP_SECRET` | server environment | [below](#app_secret) | old value as `APP_SECRET_PREVIOUS` until the job has moved everything |
| Embed secret (signs customer links) | Install page, your server's `OPENRETAIN_SECRET` | **Install › Rotate embed secret** | previous secret accepted for 7 days |
| Workspace id and embed secret together | Install page | **Install › Rotate workspace id and secret** | nothing: the old id stops at once (use after a leak); update the webhook URL in Stripe too |
| Stripe webhook signing secret | Connections | roll in Stripe, paste the new one | Stripe signs with both until the old one expires |
| Stripe restricted key | Connections | new key in Stripe, paste, delete the old one in Stripe | none needed |
| Read API and MCP tokens | Developers | create a new token, switch clients, **Revoke** the old one | both work until you revoke |
| `CRON_SECRET` | server environment and your scheduler | change both, restart | none needed (one missed run at most) |
| Mail provider key, Slack webhook | environment / Alerts | new key at the provider, update, revoke the old one | none needed |

### `APP_SECRET`

`APP_SECRET` encrypts the stored secrets (Stripe keys, webhook secrets, 2FA) and signs email links (update-card,
unsubscribe, win-back) and the 2FA step of sign-in.

1. Generate a new one: `openssl rand -base64 32`.
2. Set `APP_SECRET` to the new value and `APP_SECRET_PREVIOUS` to the old one. Restart.
   Stored secrets still open with the old key; unsubscribe links from earlier emails still work.
3. Run the scheduled job once (`curl -X POST -H "Authorization: Bearer $CRON_SECRET" $PUBLIC_URL/api/cron`) or wait for
   the next hourly run. Its response has `"secrets": {"moved": N, "unreadable": 0, …}`: every stored secret encrypted
   with the old key has been encrypted again with the new one.
4. Once a run reports `"moved": 0` and you are past the last email your customers might still click (14 days covers the
   recovery emails), remove `APP_SECRET_PREVIOUS` and restart.

Signed-in sessions stay signed in (they are stored, not signed). Someone between password and 2FA code when you restart
types the password again. An update-card link from an email sent before the rotation keeps working until the next
recovery email for that payment goes out; the newest email always carries a working link.

If `"unreadable"` is above 0, a secret opens with neither key: save it again in Connections.

### Embed secret (customer links)

Your server signs each customer link (`t1.` tokens, see [Add the cancel button](../README.md#add-the-cancel-button-to-your-app) and the Install page) with the workspace's embed
secret. **Install › Rotate embed secret** makes a new one and keeps accepting the previous one for 7 days: put the new
value in `OPENRETAIN_SECRET` on your server within that week. The workspace id, the webhook URL and the snippets stay
the same. If the secret leaked, use **Rotate workspace id and secret** instead: the old one stops at once.

Links in the older 64-character hash format are accepted only while **Install › Also accept legacy customer hashes**
is on (and `LEGACY_LINK_HASHES` is not `off`). It is off for new workspaces; workspaces that had it on before 0.3.0
keep it, with a warning on Install and Data health. The Install page shows when one was last used; switch it off once
that date stops moving. Legacy hashes do not expire and are not single-use, so switching them off is part of finishing
a rotation. Support for them is removed in 0.4.0.

### Stripe webhook signing secret

In the Stripe Dashboard, open the webhook endpoint, **Roll secret**, and choose how long the old secret keeps working
(an hour is plenty). During that time Stripe signs each event with both secrets, and OpenRetain accepts an event when
any of its signatures matches the saved secret, so pasting the new secret in **Connections** at any point in that window
loses no event. Stripe retries anything that failed for up to three days.

## Emergency rollback

When something goes wrong with retention offers or emails in production, switch the feature off first and investigate
after. Everything here takes effect on the next request and needs no deploy.

**1. From the Safety page** (owners and admins; each change is in the audit log):

- **Cancel flow off**: the cancel link is refused, and customers are sent to the **fallback cancel URL** (your Stripe
  customer portal link or your own cancel page) instead. Set the fallback URL on the same page.
- **Save offers off**: the survey still runs, no offer is shown, and an offer already on someone's screen cannot be
  accepted. Cancelling works as normal.
- **Recovery emails**, **Lifecycle emails** (card expiry, pause ending, win-back), **Payment banner**: each off on its own.
- **Shadow mode**: everything runs and is recorded, but nothing is written to Stripe and no customer email is sent.
  A customer who confirms cancelling is handed to the fallback URL (or your support email) to cancel there. The
  timeline shows what OpenRetain would have done. Customers who open an update-card link still reach Stripe's own page
  to add a card: that is the customer's change, not OpenRetain's.

**2. From the server**, when the admin is unreachable or for every workspace at once:

```sh
OPENRETAIN_KILL=all              # or a list: cancel_flow,cancel_offers,recovery_emails,payment_banner,lifecycle_emails
OPENRETAIN_SHADOW_MODE=true
```

Restart to apply. The environment can only switch more off: a workspace cannot switch back on what the environment
turned off. Remove the variables and restart to undo.

**3. If OpenRetain itself is down**, customers can still cancel: with the cancel button as a link to your billing portal
(`<a href="…portal…" data-openretain-cancel>`), the embed sends the customer there when the cancel page has not
answered within 4 seconds (`data-timeout`), and the link opens by itself when `embed.js` cannot load at all.
`<CancelButton fallbackUrl>` does the same in React. `e2e/fallback.spec.ts` covers a hung server, a refused
connection, a response slower than the timeout, a page whose scripts never load, a 200 page that never reports ready
and a 5xx answer; each ends on the fallback page. On very slow connections raise `data-timeout`. Set this up before you need it ([README](../README.md#add-the-cancel-button-to-your-app)).

**4. Undo Stripe changes** made while something was wrong: every offer a customer accepted is on their timeline (which
offer, when), and the Flows page lists the sessions. Coupons, pauses and plan switches can be reverted in the Stripe
Dashboard. Each Stripe write carries an idempotency key and the subscription metadata
`openretain_action`, so you can search for them in Stripe's logs.

## Upgrading and rolling back a release

Take a backup ([above](#backups)) before upgrading. Migrations run at startup. So far every migration has only added
tables and columns (with defaults), so an older release starts on a newer database and ignores what it does not know;
to roll back, deploy the previous image or tag. If a release ever needs a migration an older release cannot run on,
its CHANGELOG entry says so, and rolling back means restoring the backup taken before the upgrade.
