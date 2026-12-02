# Moving to the new sign-in

Only the owner runs these steps. Do them **in order**. If something looks different from this guide, **stop** before the next step.

> **Do not merge this branch into `main` or push it yet.**
> Pushing the branch can create a Vercel preview that uses the live database (step 2 fixes this).
> Merging it into `main` on GitHub releases the new app, and nobody can sign in to it until steps 3 to 5 are done.
> **The database is not protected until step 7 succeeds.**

**Until step 6, "the project folder" means this branch's folder:** `.claude/worktrees/objective-morse-b01621` inside the main project folder. The main folder does not have these tools yet. Do not archive this session or remove that folder before then.

Never put the Supabase **secret** or **service_role** key in the app, Vercel, GitHub, a file or a chat. Only the account tool in step 5 needs it.

> **Trips may exist only on drivers' phones.** The live check on 2026-11-30 found 0 trips online, because the live
> database cannot accept the old app's trips. **A database backup cannot include them.** Before step 4, ask every
> driver not to clear their browser data, and not to remove the app or change phones.
> Use only this version of update 1: an earlier draft could have erased those trips.

## 1. Check and back up (no changes)

1. In Supabase, open **SQL Editor** and run `supabase/checks/01_before_you_start.sql`. It changes nothing and shows no names, emails or passwords. Save the result.
2. **Stop and get help** if:
   - it shows an error
   - it lists a table, view, trigger, event trigger or function you do not recognise, or anything marked `VIEW` or `RUNS WITH OWNER RIGHTS`. Have its code checked first. Already checked on 2026-11-30: `rls_auto_enable` (called by `ensure_rls`) only turns on row rules for new tables, so leave it as it is. The six `issue_...` and `pgrst_...` event triggers have the names of Supabase's standard ones. Stop if any of these change. After step 4, `is_admin`, `byahe_create_profile` and `byahe_sync_email` are expected
   - "emails used twice" is not 0
   - "users whose ID cannot be copied" is not 0 (the live check found no default admin account)
   - "sign-in accounts that already exist" is not 0
3. **Back up the live database.** Run `supabase/backup/export.sql` in SQL Editor and download the one-row result as a CSV. It changes nothing and **leaves out the old passwords**. Save it outside the project folder. **Never upload it, send it or paste it into a chat:** it holds personal details. The text is encoded, **not encrypted**.
4. **Test the backup.** In the project folder, run `npm ci` once. Then run this with your file's location:

   ```powershell
   node scripts/check-backup.ts "PASTE-FULL-PATH-TO-CSV"
   ```

   It restores the backup in memory on your computer, compares every record and shows only totals. It saves nothing and never goes online. It must say **Backup OK**, and the totals must match your latest live check, apart from any new activity. On 2026-11-30 they were: users 4, vehicles 2, fuel_stations 14, fuel_price_history 4, fuel_purchases 1, allowances 0, trips 0.
5. **Encrypt the backup.** Use 7-Zip with a strong password, AES-256 and **Encrypt file names**. Keep that password somewhere else. Open the encrypted copy to make sure it works. Then delete the unprotected CSV, including from the Recycle Bin and any synced folder. Plan to delete the backups after 30 days.
6. Do steps 3 to 5 again **just before step 4 of the rollout and just before the lock (step 7)**, so the backup is up to date.

The backup does **not** include passwords, sign-in accounts, the admin list, the security rules (those are in the project files), or anything saved only on phones.

## 2. Practise with made-up data

1. Create a separate, empty practice project. **Do not use real data.** Supabase Free allows two active projects. If Supabase offers automatic row-level security (RLS) for new tables, turn it on, as your live project has it.
2. In Vercel, open **Settings > Environment Variables**. For **Preview only**, set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` to the practice project's URL and publishable key. Do this **before pushing the branch**. Do not change Production.
3. Set up the old database in the practice project. This command saves the old file; run its contents **only in the practice project**, because it has the old open rules:

   ```powershell
   git show 079f33f:supabase/schema.sql | Set-Content -Encoding utf8 "$HOME\byahe-old-schema.sql"
   ```

   New Supabase projects do not give the app access to tables automatically, but your older live project does. To match it, also run this in the **practice project only. Never run it on the live project:**

   ```sql
   grant usage on schema public to anon, authenticated, service_role;
   grant all on all tables in schema public to anon, authenticated, service_role;
   ```

4. Add a few made-up drivers with a version 4 UUID for each ID. Use inboxes you control, and give one driver a made-up `@bohol.ph` email.
5. Practise steps 3 to 7 there with a Preview release, then both rollback paths below. Check that:
   - signing up, confirming an email, resetting a password, changing an email and signing out work on a phone and a computer
   - a copied driver can reset their password, and still sees their old records
   - **signing up with a copied driver's email does not change that account or let the new person in**
   - Driver A cannot see or change Driver B's records, even through live updates. Live "deleted" messages may include a record ID, but must not include its details
   - an admin can see all records but cannot change drivers' records
   - records saved without a connection upload after reconnecting
   - a monthly budget set on one device shows on another after signing in. If two devices saved different budgets before signing in, both end up showing the one that was saved online first
6. **Do not continue until every check passes.** Then delete the practice project's data, but leave Vercel Preview pointing at it.

## 3. Set up email and sign-in (live project)

In Supabase, open **Authentication**:

1. **Custom SMTP:** add your email service. Without this, Supabase only emails your project team, and very few messages an hour.
2. **Email sign-in:** on. **Confirm email: ON. Never turn it off:** that could let a stranger take over a copied account. **Secure email change:** on.
3. Turn off phone, anonymous and any other sign-in methods.
4. Set the minimum password length to **8**. Leave "Secure password change" and "Require current password" off: the profile page does not support them yet.
5. **Site URL:** your live address. **Redirect URLs:** add only your live driver address (`https://YOUR-SITE/`) and the admin addresses you use (`https://YOUR-SITE/admin.html`, and `https://YOUR-SITE/admin` if it works). Put preview addresses only in the practice project.
6. Set the email sending limits (in Supabase and your email service) high enough for every driver to reset their password.
7. Test that email works with an address **outside** your Supabase team. Use an inbox you control that **no driver uses**.

## 4. First database update (live)

In **SQL Editor**, run `supabase/migrations/20261130_01_auth_prepare.sql`. It also makes **trips private straight away**. This protects trips saved only on phones: if the old app could download even one online trip, it would replace all the trips on that phone. The old app still saves new trips on the phone, as it does now. **Monthly budgets become private too**, and each account can have only one. The old app never saved budgets online, so it is not affected. The live check on 2026-11-30 found no budgets online; if update 1 stops because an account has two, stop and get help. **Everything else is still open.**

Create and test an ordinary account with an email that is not used in the app. Use **Authentication > Users > Add user**, and check that the new person appears in the `users` table.

## 5. Prepare the accounts (live)

1. **Create your admin account:** use **Add user** with an email that is not already used in the app and a strong, new password. Choose **Auto Confirm User** for your own admin account only, **never for drivers**.
2. Open `supabase/admin/add_admin.sql`, put your admin email between the quotes, and run it in SQL Editor. Do not save your email in the project file.
3. **Check and fix every driver's email before copying.** A wrong email could let someone else reset the password and take the account. Anyone can still change this table, so do this and items 4 to 6 in one go:
   - Make a private list of each **account ID** and its **confirmed email**. Contact each driver using details you already trust, **not the emails or phone numbers in the table**. Confirm who they are and that the account is theirs. A matching name is not enough. Keep the list out of the project folder and chats.
   - Check carefully for emails that cannot be real, such as a Gmail address with fewer than 6 characters before the `@`.
   - In **Table Editor > users**, find each row by its **account ID**. If the email is wrong, change **only `email`** to the confirmed one. Do not change `id`, `role` or anything else, and do not delete the row.
   - If you cannot confirm an email yet, change it to `ACCOUNT-ID@no-email.invalid`, using that row's full ID. It cannot receive reset emails, so the driver cannot use the new sign-in until item 7.
   - Until the new app is live, a driver whose email you changed signs in to the old app with the new email or their name.
   - Compare every row with your private list again. Never trust an old "admin" label.
4. In the project folder, check the accounts. This changes nothing:

   ```powershell
   node scripts/accounts.ts
   ```

   It asks for the project URL and secret key. The key stays hidden and is not saved. **Check that it is the live project.** Fix every problem it lists before continuing.
5. **Only if every email still matches your list, straight away,** copy the accounts. Old passwords are not copied, and no emails are sent:

   ```powershell
   node scripts/accounts.ts copy
   ```

6. **Straight after copying,** open **Authentication > Users**. Check every copied **account ID and email** against your private list. This is now the list that counts for sign-in. **If any email is wrong, stop:** do not release the app or lock the database. Use `set-email` (item 7) right away. If it refuses, someone may already have used the account, so leave it alone and get help.
7. The tool also lists the IDs of drivers who need a real email. **Confirm who each driver is outside the app** (a matching name is not enough), then run this for their account ID:

   ```powershell
   node scripts/accounts.ts set-email
   ```

   It works only for accounts that have not been used. If it stops, get help instead of going around it.
8. Tell drivers the date, that they will need to set a **new password** with "Forgot password?", and that they must sign in with their email. Ask them **not to clear their browser data**, and to open the new app on every phone they used. **They must wait until the new app is live before resetting their password.**

## 6. Release the new app at a quiet time (live)

1. Make sure your admin password works and you have the Vercel and Supabase pages open. Run the account **check** again. If there is anyone new, do step 5, items 3 to 7, for them before continuing. Compare **all** emails in **Authentication > Users** with your private list again.
2. Merge the branch into `main` and push it. Wait for Vercel to finish the **Production** release.
3. Straight away, test:
   - **admin:** sign in at `admin.html`; a wrong password and an empty form must not work
   - **driver:** use a driver who agreed to help. They reset their password, sign in and see their old records
   - **new account:** sign up, confirm the email and sign in
   - **password reset:** works for both admin and driver, and returns to the right page
4. **If any test fails, do not run step 7.** Follow "Before the lock" below. The old security problems remain until this is fixed.

## 7. Lock the database (live, straight after the tests pass)

1. Make, test and encrypt a **new backup** (step 1.3 to 1.5). Do not lock the database unless it says **Backup OK**. Then run the account **check** again. It must show **0 to copy** and **0 problems**. If someone new joined through the old app, do step 5, items 3 to 7, for them first, then run the check again. If it or the lock says an email **changed**, compare **Authentication > Users** and the `users` table with your private list. If **Authentication > Users** is right, correct only that `users` email and check again. If it is wrong, stop and follow step 5, item 6.
2. In SQL Editor, run `supabase/migrations/20261130_02_auth_lock.sql`. If it says **Stopped**, nothing changed. If it stays locked or shows another error, run `rollback;` before trying again. Fix the cause and repeat these two steps. **Do not edit the file to skip a check.**
3. Run `supabase/checks/01_before_you_start.sql` again:
   - every table must say `row rules on`
   - no `users.password` column, no old "Allow public..." rules, and no "Own rows until the lock" rule
   - only stations and prices may have `using true` (for reading)
   - record counts must match, apart from any new activity
4. Check that a visitor cannot read private data. Use your **publishable** key, never the secret one. Each line must show **False**. If any shows **True**, keep the app closed to drivers and get help right away:

   ```powershell
   $url = "PASTE-PROJECT-URL"; $key = "PASTE-PUBLISHABLE-KEY"; foreach ($table in "users","vehicles","trips","allowances","fuel_purchases","admin_members") { try { $null = Invoke-RestMethod "$url/rest/v1/${table}?select=*&limit=1" -Headers @{ apikey = $key }; "$table readable: True" } catch { if (401, 403 -contains [int]$_.Exception.Response.StatusCode) { "$table readable: False" } else { "$table - CHECK FAILED: $($_.Exception.Message)" } } }
   ```

   `CHECK FAILED` is **not** a pass. Fix the URL, key or connection, then try again.
5. Repeat the admin and driver tests from step 6. Check that the driver can add a trip and sees only their own records.

## 8. Afterwards

- Ask drivers to refresh any open app pages. Old pages may save only on that device until then. The new app uploads those records when the same driver signs in.
- **Monthly budgets now sync between devices.** Each account has one online budget. If a driver saved different budgets on different devices, the first one to reach the database is kept and shown everywhere. The other device keeps its old copy hidden, and nothing is deleted. Ask drivers to check their budget once and change it if it is wrong.
- If a driver sees "saved only on this device", they should stay connected and press **Try again**. They must not clear their browser data.
- Help drivers with no working email (step 5, item 7). If the app asks whether older records are theirs, they should say **Yes** only if they made them. **No** keeps the records on that phone, out of view.
- The old default admin cannot sign in. Keep its row, as it may own records. **Never use the old passkeys or default password again.** They stay in Git history, so change them anywhere else they were used.
- Anyone who used their old password elsewhere should change it there too.
- Check the Supabase logs for problems. They may not show whether data was misused before the lock; if you suspect it was, get advice about telling the people affected.
- Replace the secret key if it was ever pasted somewhere unsafe.
- Delete all encrypted backups on the planned date, and your private email list once every driver can sign in.
- Run `npm test` before any later change to the database rules.

## If something goes wrong

**Before the lock (step 7 has not succeeded)**
1. In Vercel, use **Instant Rollback** to go back to the old app. Do not release the new app again until it is fixed.
2. Tell drivers to wait. Any new-account test data can stay; new passwords do not work in the old app.
3. You can leave the first database update in place. To undo it, run `supabase/rollback/01_undo_prepare.sql` **after** going back to the old app. It keeps all driver records and copied accounts, but removes the admin list, so do steps 4 and 5 again before another release. **Trips and budgets stay private, and you must never reopen trips to the old app:** that could erase trips on phones. Trips and budgets added in the new app will not show in the old one, but they are not lost. The old app shows the budget saved on that device.
4. Accounts created in the new app have no old password, **so the old app can open them without one**. Remove your test accounts, and fix the new app as soon as possible.

**After the lock (step 7 succeeded)**
1. **Never go back to the old app or the open rules, and never restore the old passwords.** There is no file to undo the lock, on purpose.
2. Keep the database locked. Use the last working version of the **new** app, or fix it and release it again. If needed, show a maintenance notice while you do.
3. If someone cannot sign in, fix their email or password reset. If no admin can sign in, use the Supabase dashboard to create and confirm a replacement, then run `add_admin.sql`.
4. If records are missing, stop changing them and get help. **Never restore the backup over the live database, or open it to the old app:** its accounts have no passwords, so anyone could open them there. With help, create a new private project and run `schema.sql`. Put the decrypted backup text (without the `backup` heading) in `supabase/backup/restore.sql`, in place of PASTE-BACKUP-HERE, and run it. Do not save that copy in the project folder. Copy back only the missing records, then delete the private project and every unprotected copy.
