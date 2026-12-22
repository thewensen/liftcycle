# Supabase setup checklist

For a non-expert. Do the steps in order and tick them off. Nothing here needs code changes. The app uses Supabase for email and password sign-in (closed beta) and, once signed in, to store each person's training data in their account.

Dashboard menus and button names change often. Where a step says **verify in the dashboard**, the name below is from memory or the docs and the layout may differ. If something does not match, look for the nearest equivalent and do not guess.

## A. Keys: what is safe to share

| Item | Share it? |
|---|---|
| Project URL (`https://<project-ref>.supabase.co`) | Yes. Public by design. |
| anon public key, or the newer publishable key (`sb_publishable_...`) | Yes. Public by design. It goes into the app. Row level security (RLS) is what protects the data. |
| service_role key, or the newer secret key (`sb_secret_...`) | **Never.** It bypasses all security. Not in the repo, chat, issues, screenshots or the app. |
| Database password | **Never.** Password manager only. |
| Google OAuth client secret | **Never.** Pasted only into the Supabase dashboard. |

If a secret leaks: rotate it straight away (see Supabase's "rotate leaked API keys" guide, https://supabase.com/docs/guides/security/rotate-leaked-api-keys). The repo has a check (`node scripts/check-secrets.mjs`, also run by `npm test`) that fails if a service_role key is committed. The deploy workflow also runs `node scripts/check-secrets.mjs --dist dist` on the built site.

## B. Create the project

- [ ] 1. Sign in at supabase.com and create an organisation for LiftCycle. (The plan recommends a project separate from FitRPG. Plans cannot be mixed inside one organisation.)
- [ ] 2. Create a new project named `liftcycle`.
- [ ] 3. Region: **Sydney (ap-southeast-2)**. Pick the specific region, not a general one such as "Asia Pacific". The region cannot be changed later.
- [ ] 4. Database password: use the generator, then save it **directly** into a password manager. Do not paste it into the repo, chat or notes. You rarely need it again.
- [ ] 5. Wait for the project to finish provisioning.

## C. Run the SQL

- [ ] 6. Open the SQL editor (**verify in the dashboard**). Create a new query.
- [ ] 7. Paste the whole of `supabase/migrations/0001_init.sql` and run it. Then do the same with `0002_cardio_cycle_kind.sql` (lets cardio cycles sync) and `0003_custom_exercise_location_kinds.sql` (lets custom exercises and saved locations sync). All are safe to run again if unsure. Section J explains how to check them.
- [ ] 8. Expect "Success. No rows returned". If there is an error, stop and copy the error text (not any keys) to whoever is helping.
- [ ] 9. (Optional) run the checks in section H.

## D. Auth settings

Find these under Authentication in the dashboard (**verify in the dashboard**; the plan calls them "URL Configuration", "Providers" and "Email Templates").

- [ ] 10. Site URL: `https://thewensen.github.io/liftcycle/` (with the trailing slash).
- [ ] 11. Redirect allow-list, exact URLs only, **no wildcards** (never `*` or `**`, and never `https://*.github.io/**`, which would let any GitHub user receive login tokens):
  - `https://thewensen.github.io/liftcycle/`
  - for local testing only, you may also add `http://localhost:5173/liftcycle/` and `http://localhost:4173/liftcycle/`. Remove them on the production project if you do not test against it.
- [ ] 12. Email provider: enable the Email provider with **email and password sign-up ON** (the app signs in with a password; there is no one-time code or magic link). Turn **"Confirm email" OFF**, so sign-up returns a signed-in session at once and no verification email is sent (the built-in sender only reaches project team members). Set the minimum password length to **8** (**verify in the dashboard**: Authentication, Sign In / Providers, Email). Keep **anonymous sign-ins off**. Because email is not verified, the app warns people at sign-up to check their address, since a wrong one cannot be recovered.
- [ ] 13. Email templates: nothing to change for now. No sign-up, code or magic-link email is sent. Only "Reset password" emails are sent, and only to project team members until custom SMTP is set up (step 15). The app says so next to "Forgot password".
- [ ] 14. Google and Apple sign-in: **later, not in this phase.** Skip this step for the beta. When it is time, Google needs:
  1. In Google Cloud Console, create or choose a project.
  2. Configure the OAuth consent screen: app name, support email, and later the privacy policy link.
  3. Create credentials of type OAuth client ID, application type **Web application**.
  4. Under authorised redirect URIs add exactly `https://<project-ref>.supabase.co/auth/v1/callback`. Use your own project ref (shown in the Supabase project URL). Do not use the app URL here.
  5. Copy the client ID and client secret into Supabase under Authentication, Providers, Google, and enable it.
  6. Keep the client secret in your password manager, never in the repo.
  Google's screens change; **verify in the Google Cloud Console** and use Supabase's Google sign-in guide (https://supabase.com/docs/guides/auth/social-sign-in/auth-google) alongside this.

## E. Email sending, rate limits, pausing

- [ ] 15. The built-in email sender is for testing only. Per the Supabase docs it is not meant for production, only delivers to addresses on your project team, and has a low hourly cap. For real users you need a custom SMTP provider (SPF and DKIM set up on a domain you own). That provider will hold email addresses, so it must be named in the privacy policy. Do this before inviting anyone outside the team.
- [ ] 16. Auth rate limits: open the rate limit settings in the dashboard (**verify in the dashboard**) and read the numbers for email sends and code verification. Leave the defaults unless you have a reason. Turn on CAPTCHA before the app is public, to protect your email quota.
- [ ] 17. Free tier pausing: free projects are paused after about a week of low activity. A paused project means sync fails (the app still works locally). You can restore it from the dashboard. Upgrade to Pro before public users (it is never paused and has daily backups). On the free tier, take a manual backup now and then (`supabase db dump`).

## F. Give the app its two public values

- [ ] 18. In Project settings, API (**verify in the dashboard**), copy the **Project URL** and the **anon public / publishable key**. These two are safe to share.
- [ ] 19. In the GitHub repo, open Settings, Secrets and variables, Actions, the **Variables** tab (not Secrets), and add `VITE_SUPABASE_URL` (the Project URL) and `VITE_SUPABASE_PUBLISHABLE_KEY` (the publishable / anon key). The deploy workflow passes both into the build. Do not copy the service_role / secret key anywhere, even though it is on the same page.
- [ ] 19a. Re-run the **Deploy to GitHub Pages** workflow. **If either variable is missing or empty, the Account feature is simply off** and the app stays local-only; nothing breaks. Open Settings in the live app and check for "Account (beta)".
- [ ] 19b. Add your closed-beta testers' email addresses to the project team if you want password-reset emails to reach them (see step 15).

## G. Reminders for later (not now)

- [ ] 20. Delete-account (marked beta in the app) calls the `delete_me()` function. Test it on a throwaway user before real users (see H): sign up in the app, then Settings, Account (beta), Delete account, and check the user is gone under Authentication, Users. If Supabase refuses, an Edge Function is the fallback.
- [ ] 21. **Before public launch (the pre-launch list):**
  - custom SMTP (needed for password-reset emails to reach anyone, and for any verification email);
  - email verification, or social login (Google, Apple), because with "Confirm email" off anyone can sign up with any address, and a mistyped address cannot be recovered;
  - CAPTCHA on sign-up and sign-in, to stop sign-up abuse and protect the email quota;
  - the Pro plan (free projects pause after about a week of low activity);
  - a lawyer's review of the in-app Privacy page (it is a draft) and the consent text;
  - run the Security Advisor (**verify in the dashboard**).

## H. How to check the setup

Run these in the SQL editor.

1. RLS is on (expect `true`):
   ```sql
   select relrowsecurity from pg_class where oid = 'public.records'::regclass;
   ```
2. Exactly three policies, none for delete (expect select, insert, update):
   ```sql
   select policyname, cmd from pg_policies where tablename = 'records' order by cmd;
   ```
3. Every public table has RLS on (expect zero rows):
   ```sql
   select tablename from pg_tables where schemaname = 'public' and not rowsecurity;
   ```
4. anon has no rights on the table (expect zero rows):
   ```sql
   select privilege_type from information_schema.role_table_grants
   where table_schema = 'public' and table_name = 'records' and grantee = 'anon';
   ```
5. The functions exist and anon cannot run them (expect `false, false, true`):
   ```sql
   select has_function_privilege('anon', 'public.push_records(jsonb)', 'execute'),
          has_function_privilege('anon', 'public.delete_me()', 'execute'),
          has_function_privilege('authenticated', 'public.push_records(jsonb)', 'execute');
   ```
6. The public key really cannot read data. In a terminal (use your own URL and anon key; this is the safe key), expect `permission denied` or `[]`, never rows:
   ```
   curl "https://<project-ref>.supabase.co/rest/v1/records?select=*" -H "apikey: <anon key>"
   ```
7. Dashboard checks (**verify in the dashboard**): region shows Sydney; Site URL and redirect list match step 10 and 11 exactly; the Security Advisor shows no errors for `records`.
8. Optional full proof: run the pgTAP tests locally as described in [README.md](README.md).

## I. What the app does with this

- Settings, Account (beta) appears only when both build variables are set. Sign-up and sign-in use email and password. The Supabase library is loaded only when someone opens Account or already has a stored session. Local-only users never download it and the app makes no calls to Supabase.
- Once signed in, training data syncs to the `records` table (see section J). The first sign-in on a device combines the two by itself (no prompt) and never deletes either side; the plan trained on last stays active. The phone keeps its own copy for offline use.
- Sign out only signs out this device (local data and the sync bookmark stay). A different account signing in there replaces that data, but only when all of it is saved in the first account. Delete account calls `delete_me()`, which removes the sign-in and the synced rows, then forgets the sync bookmark. Neither touches training data on the phone.
- If sign-up says it "needs email confirmation", "Confirm email" is still on (step 12).

## J. Running the migrations, and checking your data landed

### Run the migrations (SQL editor)
1. Open the SQL editor, New query. Paste all of `supabase/migrations/0001_init.sql`, run it, expect "Success. No rows returned".
2. New query again. Paste all of `supabase/migrations/0002_cardio_cycle_kind.sql` and run it. **Sync needs 0002**: without it the app shows "Not everything can be saved yet" and holds back cardio plans (everything else still syncs). After running it, open Settings, Account and tap **Try again**.
3. New query again. Paste all of `supabase/migrations/0003_custom_exercise_location_kinds.sql` and run it. **Sync needs 0003** from the release with custom plans and Quick workout (schema v7): without it the app shows "Not everything can be saved yet" and holds back custom exercises and saved locations (everything else still syncs). It only widens the kind check; it changes no rows and no row level security. After running it, tap **Try again**.
4. All three are safe to run twice. Check 0002 and 0003 took effect (expect the list to include `cardio_cycle`, `custom_exercise` and `location`):
   ```sql
   select pg_get_constraintdef(oid) from pg_constraint where conname = 'records_kind_check';
   ```
   And that 0001 is in place (expect `true, true`):
   ```sql
   select to_regclass('public.records') is not null, to_regprocedure('public.push_records(jsonb)') is not null;
   ```

### Check your data landed
1. Sign in on the phone and wait for "Saved to your account" in Settings, Account.
2. Dashboard, Table Editor, `records`. Filter `user_id` equals your user (Authentication, Users shows the id).
3. Expected rows per `kind` (not deleted): `profile` 1, `settings` 1, `mesocycle` one per plan you have had, `log` one per logged workout, `lift` one per exercise you have lifted, `review` one per review, `run` one per cardio session, `cardio_cycle` one per cardio plan, `custom_exercise` one per exercise you made, `location` one per saved location. Or in SQL:
   ```sql
   select kind, count(*) filter (where not deleted) as live, count(*) filter (where deleted) as deleted
   from public.records where user_id = '<your user id>' group by kind order by kind;
   ```
4. Theme, sound and run cue settings are per device and are not in the `settings` row.
