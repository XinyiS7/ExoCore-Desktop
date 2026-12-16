# PWA icons — update checklist

Icons in this folder: `favicon.svg`, `icon-192x192.png`, `icon-512x512.png`
(same set lives in `packages/{app,chat-core,chronicle,council}/public/`).

Master source is `Eicon.svg` at the repo root. After redrawing it:

1. Copy `Eicon.svg` over each package's `public/favicon.svg`.
2. Regenerate the PNGs: `node scripts/convert-icons.mjs` (or `pnpm convert-icons`).
3. **Bump the `?v=` suffix on the icon URLs** — see below.
4. Rebuild: `pnpm --filter exo-app build` (dist is bind-mounted into nginx).

## Why the `?v=` suffix matters

Chrome/Edge key the installed PWA's desktop icon cache on the **icon URL**, so if the
URL stays `icon-512x512.png` the browser keeps the cached bitmap and hands the old
icon to the new shortcut. Manifest and `index.html` therefore carry `?v=YYYYMMDD`:

- `packages/app/vite.config.ts` → manifest `icons[].src`
- `packages/app/index.html` → `<link rel="icon">`

Bump both whenever the artwork changes. Chrome picks it up on the next manifest
refresh (app launch / install); a fresh install works right away.

## If a Windows shortcut still shows the old icon

Check in this order — the stale layer is usually the last one, not Chrome:

1. **Chrome app icon cache** (should already be the new bitmap after step above):
   - `%LOCALAPPDATA%\Google\Chrome\User Data\Default\Web Applications\_crx_<app-id>\<App Name>.ico`
   - `%LOCALAPPDATA%\Google\Chrome\User Data\Default\Web Applications\Manifest Resources\<app-id>\Icons\`
   - Old leftover duplicates: Chrome uninstall/reinstall can leave an old
     `_crx_<old-app-id>` folder and a `Start Menu\Programs\Chrome-Apps\<App>.lnk`
     shortcut behind — delete the old pair.
2. **Windows shell icon cache** — keys icons by shortcut path in
   `%LOCALAPPDATA%\Microsoft\Windows\Explorer\iconcache_*.db`:
   stop `explorer.exe`, delete `iconcache*.db`, start `explorer.exe` again
   (logoff/logon also does it).
