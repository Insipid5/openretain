# Operations

Scheduled jobs, backups, restores, secret rotation, the emergency brake, upgrades and rollbacks, and an incident
checklist for a self-hosted OpenRetain. The job, backup, restore, rotation and emergency-brake recipes are the ones the
tests run: `tests/jobs.integration.test.ts`, `scripts/backup-restore-check.mjs` (Postgres, in CI),
`tests/backup-restore.test.ts` (embedded database), `tests/secret-rotation.test.ts`, `tests/links.integration.test.ts`
and `tests/safety.integration.test.ts`.

- [Scheduled jobs](#scheduled-jobs)
- [Backups](#backups)
- [Restoring](#restoring)
- [Rotating secrets](#rotating-secrets)
- [Emergency rollback](#emergency-rollback)
- [Upgrading and rolling back a release](#upgrading-and-rolling-back-a-release)
- [Incident response checklist](#incident-response-checklist)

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

### Upgrade

1. **Read the CHANGELOG** entries between your version and the new one. A release whose migration an older release
   cannot run on says so there (none so far).
2. **Back up** the database ([Backups](#backups)) and keep the file next to the version it came from, e.g.
   `openretain-0.3.0-2026-12-05.dump`.
3. **Pin the new version.** Run a version, never a moving target:
   - built from source (the bundled `docker-compose.yml` builds the image): `git fetch --tags`, then
     `git checkout v<version>`, then `docker compose up -d --build`;
   - with a published image (the Docker workflow pushes `ghcr.io/<owner>/openretain:<version>` for each version tag):
     set `image: ghcr.io/<owner>/openretain:<version>` (not `latest`) and run `docker compose pull && docker compose up -d`.
   Note the previous version (tag or image) before you change it: it is what a rollback goes back to.
4. **Migrations run on start.** The app applies the migrations in `drizzle/` when it opens the database, before it
   answers requests; there is no separate migrate command. A migration that fails stops the start, and the error is in
   the container log.
5. **Verify.**
   - `GET /api/health` answers `200` (`{"ok":true}`): the app is up and the database answers.
   - Call `POST /api/cron` once (or wait for the next scheduled tick), then `GET /api/health/jobs` answers `200`:
     every job ran and succeeded on the new version.
   - Data health: the setup checks are green, and the newest Stripe events show results, not errors.
   - Optional: open a cancel flow preview (Flows › a flow › Preview); a preview writes nothing to Stripe.

### Roll back

Migrations are **forward-only**: there are no down migrations, and an older release never undoes what a newer one
added. So far every migration has only added tables and columns (with defaults) or changed a column's default, so an
older release starts on the newer database and ignores what it does not know.

- **Usual case** (the CHANGELOG says nothing about rollbacks): deploy the previous tag or image again. The newer
  columns stay and are used again when you upgrade later.
- **When the CHANGELOG says a migration cannot be rolled back**, or the new release wrote data you do not want: stop
  the app, restore the backup taken in step 2 ([Restoring](#restoring)), then start the previous tag or image. Stripe
  events that arrived after the backup are not in the restored database: run **Sync now** on Data health to read every
  customer from Stripe again, then the reconciliation report (below) to see what still differs, such as an offer
  applied or a failed payment recorded in between.

## Incident response checklist

When customers see something wrong (an offer that should not be there, an email that should not have gone out, a
cancellation that did not happen), in this order:

1. **Stop the harm first.** On the Safety page turn on **shadow mode**, or switch off only the feature involved (cancel
   flow, save offers, recovery emails, lifecycle emails, payment banner). If the admin pages are not reachable, set
   `OPENRETAIN_SHADOW_MODE=true` or `OPENRETAIN_KILL=…` on the server and restart ([Emergency rollback](#emergency-rollback)).
   Cancelling keeps working: with the cancel flow off, customers go to your fallback cancel URL.
2. **Keep the evidence.** Take a backup now, before you change data. Note the time window.
3. **Find what happened.** The customer's timeline shows every offer, cancellation and email with its time; the audit
   log shows who changed settings; Data health shows the Stripe events, their results and the scheduled jobs' runs and
   errors.
4. **Compare with Stripe.** Download the **reconciliation report** (Data health › Billing reconciliation,
   [reconciliation.md](reconciliation.md)): per customer it sets status, plan, MRR, pause and discount ends, recent
   cancellations and offers, and open failed payments against what Stripe says now, and notes what a difference
   usually means. It reads Stripe and changes nothing.
5. **Repair.** Revert unwanted Stripe changes in the Stripe Dashboard (each OpenRetain write carries the subscription
   metadata `openretain_action`), replay failed webhook events from Data health, and run **Sync now** to read every
   customer from Stripe again.
6. **Roll back the release** if a new version caused it ([Roll back](#roll-back)).
7. **Turn features back on** one at a time, leaving shadow mode last, and watch Data health and `/api/health/jobs`.
8. **Write down** what happened and what changed. A security issue goes to the address in
   [SECURITY.md](../SECURITY.md).
