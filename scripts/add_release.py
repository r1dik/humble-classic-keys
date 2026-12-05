#!/usr/bin/env python3
"""Add a Mozilla-signed .xpi to releases/ and list it in updates.json.
Usage: scripts/add_release.py path/to/signed.xpi"""
import hashlib, json, shutil, sys, zipfile, os
src = sys.argv[1]
with zipfile.ZipFile(src) as z:
    man = json.loads(z.read("manifest.json"))
    if not any(n.startswith("META-INF/") for n in z.namelist()):
        sys.exit("This .xpi isn't signed (no META-INF/). Sign it with Mozilla first.")
ver = man["version"]
addon_id = man["browser_specific_settings"]["gecko"]["id"]
name = f"humble-classic-keys-{ver}.xpi"
root = os.path.join(os.path.dirname(__file__), "..")
dest = os.path.join(root, "releases", name)
os.makedirs(os.path.dirname(dest), exist_ok=True)
shutil.copyfile(src, dest)
digest = hashlib.sha256(open(dest, "rb").read()).hexdigest()
up_path = os.path.join(root, "updates.json")
data = json.load(open(up_path))
ups = data["addons"][addon_id]["updates"]
ups[:] = [u for u in ups if u["version"] != ver]
ups.append({
    "version": ver,
    "update_link": f"https://r1dik.github.io/humble-classic-keys/releases/{name}",
    "update_hash": f"sha256:{digest}",
    "applications": {"gecko": {"strict_min_version": man["browser_specific_settings"]["gecko"].get("strict_min_version", "140.0")}},
})
ups.sort(key=lambda u: [int(x) for x in u["version"].split(".")])
json.dump(data, open(up_path, "w"), indent=2)
print(f"Added {name} ({digest[:12]}…) to updates.json")
