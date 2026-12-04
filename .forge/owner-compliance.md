# Owner-only compliance steps (go into the one owner checklist)

1. Legal pages: only needed if you run a hosted version for others. Create ~/.config/oss-forge/owner-profile.yaml
   (operator / legal name, city + country, support email, governing law, courts), then run legal_docs.py.
   Self-hosters run OpenRetain under their own name, so the open-source repo does not need these pages.
2. Have a lawyer read the generated privacy policy, terms and DPA before a hosted plan takes money.
3. Hosting: Railway Hobby has no SMTP, no backups and no DPA; use Pro (or another host with a DPA) for a hosted plan.
4. Turn on 2FA on GitHub, Stripe, Railway and the email provider accounts.
5. Stripe: use a restricted key (the Connections help lists the exact permissions), never the full secret key.
