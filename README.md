# Time Clock

A standalone time clock for one Android tablet. Staff tap their name, enter a PIN, and are punched in or out. One admin PIN opens corrections, pay-period hours, a CSV export and backups. It has no server and no link to any other system: everything is stored in the tablet's own browser.

## Run the tests

```
node --test test/
```

Needs Node 20 or newer. No packages to install.

## Put it on the tablet

The app is plain files with no build step. A browser only allows offline install from an https address, so the files are hosted once on a static site (for example GitHub Pages, serving this folder). The site holds code only, never punches or names.

1. Host this folder on any static https site.
2. On the tablet, open the address in Chrome.
3. Chrome menu, then **Add to Home screen** (or **Install app**). It now opens full-screen and works with no internet.
4. If Chrome refuses to install, it may want 192px and 512px PNG icons: export them from `icon.svg` and add them to `manifest.webmanifest`.

To try it on a computer: `python -m http.server 8211` in this folder, then open `http://127.0.0.1:8211/`.

## First run

1. Tap **Admin**. Create the admin PIN (4 to 8 digits).
2. **People**: add each person and set their PIN (4 to 6 digits).
3. Check **Settings**: the pay period start date and length (default: weekly from Monday 2026-01-05).

## Day to day

- Staff: tap name, PIN, done. The screen shows whether they went in or out.
- Admin: **Punches** to add a missing punch, edit times or void one (a reason is required and the original times are kept). **Hours** for the period totals and the CSV. Anyone still clocked in is listed, because open punches are left out of the totals.

## Nightly backup to Google Drive (optional)

While the app is open and connected, it saves a backup to your Google Drive once a night after 11 pm, and catches up the next time it is open after a missed night. It keeps the newest 14 dated files in a "Time Clock backups" folder and only touches files it created. A failed sign-in never stops punching; the admin screens show a warning instead. Leave the tablet on with the app open overnight.

One-time setup (about 10 minutes, on a computer):

1. Go to https://console.cloud.google.com/ and create a project (any name).
2. **APIs & Services, Library**: enable **Google Drive API**.
3. **OAuth consent screen** (Google Auth platform): choose **External**, fill in the app name and your email. Add the `drive.file` scope. Add your own Google account as a test user, or publish the app (this scope needs no Google review).
4. **Credentials, Create credentials, OAuth client ID**: type **Web application**. Under **Authorized JavaScript origins** add the address the app is served from, for example `https://maxlalonde.github.io` (no path, no trailing slash).
5. Copy the **Client ID**. It is not a secret.
6. On the tablet: Admin, Settings, **Google Drive backup**. Paste the client ID and tap **Connect**. Sign in and allow access.

If it says "needs reconnect", tap **Reconnect** in Settings. Google's sign-in expires, so expect to do this now and then. While the app is in Google's "testing" mode that can be weekly; publishing it avoids that.

The backup file holds names, hours and PIN hashes, and goes to your own Drive.

## Backup, restore and the things that can go wrong

- **Backup** (Settings, Download backup) saves one file with everything. Do it at least weekly; the admin screen warns after 7 days. Move the file off the tablet.
- **Restore** replaces everything on the tablet with the file.
- The backup file holds names, hours and PIN hashes. Keep it private. It is never to be committed to a repository (`.gitignore` blocks the usual name).
- Clearing the browser's site data, uninstalling the app or wiping the tablet deletes all hours. The app asks the browser to keep its data, which helps, but a backup is the real protection.
- The PIN stops casual misuse, not a determined person with the tablet who can open the browser's developer tools.
- Five wrong PIN tries lock that PIN for five minutes.
- The tablet's clock is the clock. If it is wrong, punches are wrong; keep automatic time on.
