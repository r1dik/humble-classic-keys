# Humble Classic Keys

Firefox extension that replaces Humble Bundle's new library page with an old-style keys page:
one list, hide redeemed/expired, working search, platform filter, Reveal → Copy → Redeem on Steam/GOG,
expiry warnings, CSV export, and game art looked up on Steam.

Also restores Humble Choice pages at /membership/home: every month in a sidebar, each month's games on one page
with art, Steam store links and Reveal/Copy/Redeem buttons.

Humble's own page stays reachable at `/home/library?newui=1`.

## Install
Get the latest signed build from https://r1dik.github.io/humble-classic-keys/ — installed copies auto-update
through `updates.json` on GitHub Pages.

## Releasing a new version
1. Bump `version` in `manifest.json` and push.
2. **Automatic:** Actions → *Sign and publish* → Run workflow (needs `AMO_JWT_ISSUER` / `AMO_JWT_SECRET` secrets).
   **Manual:** `scripts/build.sh`, upload the .xpi on the AMO Developer Hub (On your own), download the signed file,
   then `scripts/add_release.py signed.xpi` and push.
