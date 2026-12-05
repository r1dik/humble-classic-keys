Humble Classic Keys (Firefox 128+)

Replaces humblebundle.com/home/library with an old-style keys page:
one list, Hide redeemed / Hide expired, working search, platform filter,
sorting, 25/50/100/all per page, Reveal -> Copy -> Redeem on Steam/GOG,
expiry warnings, CSV export of revealed keys, and game art
(looked up by title on Steam's public store search, cached, only for rows
you scroll to; titles with no confident match get a coloured tile).

Humble's own new page is still at /home/library?newui=1 (link in the top bar).
Nothing is revealed unless you click Reveal and confirm.

INSTALL (quick, until Firefox restarts):
  about:debugging#/runtime/this-firefox -> Load Temporary Add-on -> pick the .xpi

INSTALL (permanent):
  Firefox Developer Edition / Nightly / ESR: about:config ->
  xpinstall.signatures.required = false, then drag the .xpi into Firefox.
  Regular Firefox needs it signed: free "unlisted" signing at
  addons.mozilla.org/developers (or `web-ext sign`), then install the signed file.

If the page doesn't change: about:addons -> Humble Classic Keys ->
Permissions -> allow www.humblebundle.com.
