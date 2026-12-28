# Going online

Last updated: 2026-12-26. This is the only guide to follow. Older deployment documents in this folder are out of date.

**You** = needs your account, payment or password. **Claude** = can be done for you when you ask. Nothing is published until you say so.

## Do this first: the old public site

`https://qa-management-system-seven.vercel.app` is still online and connected to a database. Its public page code contains the demo passwords, including the platform administrator's. Whether those accounts still work was not tested.

You do not have access to that Vercel project, so somebody else has to switch it off.

- [ ] **You:** ask the person who owns the Vercel project and the GitHub repository `loveneeta/QA-Management-System` to pause or delete the site and change its database password.
- [ ] **You:** find out whether real company data was ever entered there. If so, ask for a backup before anything is deleted.
- [ ] Never reuse any password from that site.

The new site below shares nothing with it: new accounts, new database, new passwords.

## 1. Open your own accounts

Use a company email address, not a personal one, and turn on two-step sign-in for each account.

| Need | Suggested | Notes |
| --- | --- | --- |
| App server | Railway, region Singapore | Runs the app all the time. The code can be sent from this computer, so GitHub is not needed. |
| Database | Neon, region Singapore | Make a new, empty PostgreSQL project. |
| Photos and drawings | Cloudflare R2 | One **private** bucket, with a key for that bucket only. |
| Email | Your company mailbox, or any service with SMTP on port 465 | Needed for password resets and alerts. |
| Web address | For example `qa.yourcompany.com` | Optional at first: the app server gives you a free https address. |

Check each provider's current prices before paying. Any other server that runs Node 20.12 or newer all the time also works, including Vercel Pro in an account of your own.

- [ ] **You:** open the accounts, create the empty database and the private bucket, and note the web address.

## 2. Fill in the settings on this computer

```bash
cp .env.online.example .env.online.local
```

- [ ] **You:** open `.env.online.local` and fill in parts 1 to 5. Never paste this file into a chat or an email. It is not uploaded with the code.

## 3. Prepare the online database

```bash
npm run online:setup
```

It creates the tables, a restricted user for the app, strong secrets, your company and its first administrator. It stops if the database already has a company in it. It prints a link for the administrator to choose a password; use it after step 5. If the link expires:

```bash
npm run online:setup -- link your@email.com
```

Do not use `npm run db:setup` for this. It is only for a developer's own computer and now refuses anything else.

## 4. Check before publishing

```bash
npm run online:check
```

It tests the settings, database, company separation, activity log, demo accounts and photo storage. The website part will say it does not answer yet. Fix everything marked FAIL.

## 5. Publish

- [ ] **You:** copy the values from `.env.online.local` into the server's own settings page. Leave out `COMPANY_NAME`, `COMPANY_CODE`, `ADMIN_NAME`, `ADMIN_EMAIL` and `PLATFORM_ADMIN_EMAIL`.
- [ ] **You:** sign in to the app server from this computer (its own sign-in page opens in the browser).
- [ ] **Claude, when you say so:** send this version to your app server. `.env` files, photos and backups on this computer are left out.
- [ ] Scheduled jobs: call these with the header `Authorization: Bearer <CRON_SECRET>`: `/api/cron/jobs` every 5 minutes and `/api/cron/quality-alerts` once a day. On Vercel, `vercel.json` does this.
- [ ] Only on Vercel: add `VERCEL_SUPPORT_LARGE_REQUEST_BODY=1` and the 4 GB function memory setting, or files over 4.5 MB are refused.
- [ ] Recommended: keep the code in a private GitHub repository of your own. This folder has no version history yet.

Then run the check again. It must end with "Ready":

```bash
npm run online:check
```

## 6. First day

- [ ] Open the administrator's link and choose a password. Turn on two-step sign-in under Security.
- [ ] Company page: logo, address, stamp text. Switch on email alerts and send yourself a test.
- [ ] Add your team, floors, customers, products and drawings.
- [ ] Approve checklists for your main products.
- [ ] On a real phone: one inline inspection with photos, from start to signed approval.
- [ ] Print one lot label and scan it.

Start with real products, not a copy of the database on this computer: that one holds hundreds of test companies.

## 7. Keep it safe

- [ ] **You:** turn on the database provider's automatic backups and note how many days they are kept.
- [ ] **You:** turn on version history for the bucket, so a deleted photo can be brought back.
- [ ] Restore a backup into a spare database once, before you depend on it, and then every few months.
- [ ] Before each new version: back up, run the `db:migrate` scripts it lists, publish, run `npm run online:check`.
- [ ] Decide how long photos and records are kept.

## What was tested, and what was not

Rehearsed on 26 December 2026 on this computer: production build without any settings, setup on an empty PostgreSQL 16 server with an owner that is not a superuser, every check above, the administrator's link, secure sign-in, saving and reading pictures through the S3 protocol with its signatures verified, scheduled jobs, and 29 test suites on a brand-new database. The check was also given a broken setup and reported each fault.

Not tested: real Railway, Vercel, Neon, R2, S3, email and WhatsApp accounts, many people at once, and a physical phone.
