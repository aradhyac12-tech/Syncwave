# SyncWave web (connection only)
Deploy this folder as its own Vercel project (Root Directory empty / this folder, Framework Vite or Other).
- `index.html` + `src/` : the join page. No audio, no receiver, no hosting of the app.
- `api/presence.ts` : same-network discovery.
Setup (required: without shared storage, hosts are usually not found). Pick ONE:
- Supabase: set `SUPABASE_URL` and `SUPABASE_ANON_KEY` (or `SUPABASE_PUBLISHABLE_KEY`) in Vercel, and run `supabase/presence.sql` once in that project's SQL Editor.
- Upstash: Vercel -> Storage -> add Upstash Redis (sets KV_REST_API_URL / KV_REST_API_TOKEN). Used first if both are set.

Recommended: env `PRESENCE_SALT` = long random text. Redeploy after any change.
Check: open `https://<your-site>/api/presence` -> it must show `"ready":true`. Open it on the host phone and on a receiver: the `network` value must match.
Then in the SyncWave host app type this site's address (e.g. your-project.vercel.app) once.

## 0.20.4 (join page hang fix)
- The page no longer navigates to a host by itself. An unreachable private address (receiver on another network, mobile data, router client isolation) made the browser hang until ERR_CONNECTION_TIMED_OUT. Now the person taps the host that was found; it opens in a new tab so this page can still show a hint.
- Only hosts seen in the last 15 s are offered (a stopped host stays in the store ~25 s).
- Warning when the browser reports a cellular connection; hint after 30 s of searching; polling pauses while the tab is hidden.
- `api/_lib.ts`: Redis REST call has a 2.5 s timeout, so a slow store answers 503 quickly instead of holding the request open.

## 0.20.9 (universal link, no flashing, auto connect)
- ONE permanent link/QR: the site address itself (https://syncwave-liart.vercel.app/). No token in it; the page finds the host on the same network by itself and, if exactly one host is found (and the device is not on mobile data), connects after a 2 s cancellable countdown using a single replace-navigation.
- No more 2-3 flashing pages: critical dark background inlined in index.html (CSP hash in vercel.json / _headers), index.html is never cached (hashed assets are immutable), unknown paths rewrite to the page instead of a white 404, asset base is `/`, navigation uses location.replace.
- Auto reconnect: page re-checks immediately when the network comes back or the tab returns; receiver (host app client) now retries forever with a 5 s cap and retries at once on online/visible.
- Redeploy this folder on Vercel (the CSP hash changed with index.html).

## 0.20.22 (logo theme)
- Join page recolored to the SyncWave logo palette (charcoal / amber / cream); favicon and touch icon added.
- The inline <style> in index.html changed, so its CSP hash was recomputed in vercel.json and public/_headers. Redeploy so both are updated together.
- NOT VERIFIED: not deployed or viewed on a phone.

## 0.20.33 (join fix, aligned with host 0.20.33)
- Fixed: tapping a host (or Cancel -> tap) opened the host in a new tab AND navigated the current tab (`window.open` with `noopener` always returns null), so two receivers used one pairing token and the join looked stuck. Now exactly one navigation.
- `src/shared/joinLink.ts` and `src/shared/rendezvous.ts` are byte-identical to the host zip's `shared/` copies; `api/` keeps the 2.5 s store timeout.
- NOT VERIFIED on a phone / real Vercel deployment.

## 0.20.33 (re-verified against host zip syncwave-v20_33-cinema-item)
- Re-checked file by file against the host zip: `src/shared/joinLink.ts` and `src/shared/rendezvous.ts` are byte-identical to the host's `shared/`; `api/presence.ts` is identical; `api/_lib.ts` differs only in the import path (`../src/shared/`) and keeps the 2.5 s store timeout. No code changes were needed in this folder.
- NOT VERIFIED on a phone / real Vercel deployment.

## 0.20.33 (QR + no-storage hint)
- The host QR code now carries the host address and session code (#h=...&p=...&t=...) as well as the site address, so scanning it joins even when automatic discovery finds nothing. It used to encode only the bare site address.
- The join page now says so on screen when the site has no storage add-on (persistent:false from /api/presence), the usual reason a host is never found.
- NOT VERIFIED on a phone / real Vercel deployment.

## 0.20.34 (connection fix)
- Cause found on the live deployment: only `SUPABASE_URL` / `SUPABASE_ANON_KEY` were set, and the code read only Upstash/KV variables, so presence lived in per-instance memory.
- Supabase storage added (`supabase/presence.sql` must be run once). If configured storage fails, the function falls back to memory and reports `persistent:false`.
- `GET /api/presence` is a setup check (storage, ready, network tag).
- Join page: message when the search keeps failing; a bad link no longer stops the search; Back button lists hosts again instead of jumping back; two inline style attributes blocked by the CSP removed; a second scan in the same tab works.
- NOT VERIFIED: not deployed, not run against a real Supabase project, not tried on a phone.
