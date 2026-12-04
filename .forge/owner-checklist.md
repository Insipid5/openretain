# What only you can do: OpenRetain

One list, in order. When every step is done, tell the agent 'done'. Paste secrets only where the step says.

1. **GitHub** [github-new-repo]
   github.com/new › owner Insipid5 › name openretain › Private for now › no README, no licence (the repo has them) › Create. Then tell the agent 'repo ready'.
   https://github.com/new

2. **Brevo (email over HTTPS)** [brevo-key] (SECRET: paste into the chat)
   Brevo › SMTP & API › API keys › Generate a new API key, name it after the project. Paste it into the chat once as BREVO_API_KEY; the agent sets it on Railway and does not store it.
   https://app.brevo.com/settings/keys/api

3. **Railway** [railway-token]
   Nothing to create: cloud-control gets RAILWAY_API_TOKEN = ${{shared.RAILWAY_API_TOKEN}} from the studio project. Only if the studio keys were never set up, run the studio checklist first.

4. **GitHub** [github-public] (after github-new-repo)
   When the launch checklist is green: repo › Settings › General › Danger Zone › Change visibility › Public. Then Settings › Pages › Source: GitHub Actions; Settings › Security › Private vulnerability reporting: Enable.

## Good to know

- Private repos on the free plan hide Pages, Social preview and Wikis: they appear only after Change visibility › Public. The Go public workflow (starter) publishes the release and the landing page on the visibility change; upload the social preview right after.
- Agents here cannot: merge PRs into main, create releases, change scheduled tasks or delete files on the PC. Plan for it: open PRs early, keep main green, and hand the owner ONE click list (merge X, merge launch PR, Public, social preview).
- Launch PR pattern: everything that should only appear at launch (buy buttons, 'available now' copy) sits in one PR merged right before going public; merging it while private is safe.
- Profile README rules: show 'Cofi' only (never the full name), no city, no 'for course members' wording on Veyro, ONE featured banner.
- Commit author: display name Cofi with the ID+Insipid5@users.noreply.github.com address.
- Never push to main while the owner is filling a form in the deployed app: every push redeploys. Use a branch + PR and merge when the owner is done.
- The sender team.veyroapps@gmail.com is already verified: reuse it as MAIL_FROM ("OpenRetain <team.veyroapps@gmail.com>").
- Free plan: 300 emails a day. Railway Hobby blocks SMTP, so the app sends over HTTPS only.
- Project tokens cannot attach a GitHub repo to a new service (deploymentTriggerCreate: Bad Access, verified Dec 2026): cloud-control uses the account token.
- Variable changes are STAGED until someone clicks Deploy (MCP accept-deploy asks the owner); check get-staged-changes after setting variables.
- Shared variables live per project: reference them as ${{shared.NAME}} so the agent never handles a secret value.
- Hobby blocks outbound SMTP: send email with Brevo or Resend over HTTPS.
- Backups and the DPA need the Pro plan.
- Set "Wait for CI" (checkSuites) on every service so a red main never deploys (round-3 P1-11).
- Variables can use ${{secret(32)}} generators; check the Variables tab shows a value, not the formula.
- Health check path /api/health (railway.json); Railway sets PORT (often 8080).
