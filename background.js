/* Looks up game artwork on Steam's public store search. Results are cached in
 * extension storage so each title is only searched once. */
const CACHE_PREFIX = "img:";
const MISS_TTL = 7 * 24 * 3600 * 1000; // retry titles with no match after a week
let active = 0;
const queue = [];

const norm = (s) =>
  String(s || "")
    .toLowerCase()
    .replace(/[™®©]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

function cleanTitle(t) {
  return String(t || "")
    .replace(/\((?:row|steam|gog|epic|na|eu|us|global|key)[^)]*\)/gi, "")
    .replace(/\s+-\s+(?:steam|gog)\s*(?:key)?$/i, "")
    .replace(/[™®©]/g, "")
    .trim();
}

function similarity(a, b) {
  const A = new Set(norm(a).split(" ").filter(Boolean));
  const B = new Set(norm(b).split(" ").filter(Boolean));
  if (!A.size || !B.size) return 0;
  let hit = 0;
  for (const w of A) if (B.has(w)) hit++;
  return hit / Math.max(A.size, B.size);
}

async function search(title) {
  const hit = await searchOnce(title);
  if (hit) return hit;
  // DLC / packs / playtests: fall back to the base game's art
  const base = cleanTitle(title)
    .replace(/\s+(?:dlc|playtest|demo|soundtrack|ost)$/i, "")
    .split(/\s+[-–—]\s+/)[0]
    .trim();
  return base && norm(base) !== norm(cleanTitle(title)) ? searchOnce(base) : null;
}

async function searchOnce(title) {
  const term = cleanTitle(title);
  if (!term) return null;
  const url = "https://store.steampowered.com/api/storesearch/?l=english&cc=US&term=" + encodeURIComponent(term);
  const res = await fetch(url, { credentials: "omit" });
  if (res.status === 429) throw new Error("rate-limited");
  if (!res.ok) return null;
  const data = await res.json();
  let best = null, score = 0;
  for (const it of data.items || []) {
    const s = norm(it.name) === norm(term) ? 1 : similarity(it.name, term);
    if (s > score) { score = s; best = it; }
  }
  if (!best || score < 0.6) return null;
  return { appid: best.id, img: best.tiny_image || null, name: best.name };
}

function pump() {
  while (active < 2 && queue.length) {
    const job = queue.shift();
    active++;
    (async () => {
      try {
        const hit = await search(job.title);
        const entry = hit ? { ...hit, t: Date.now() } : { miss: true, t: Date.now() };
        await browser.storage.local.set({ [CACHE_PREFIX + norm(job.title)]: entry });
        job.resolve(entry);
      } catch (e) {
        if (e.message === "rate-limited") { queue.unshift(job); await new Promise((r) => setTimeout(r, 15000)); }
        else job.resolve({ miss: true });
      } finally {
        active--;
        setTimeout(pump, 250);
      }
    })();
  }
}

async function lookup(title) {
  const key = CACHE_PREFIX + norm(title);
  const got = (await browser.storage.local.get(key))[key];
  if (got && (!got.miss || Date.now() - got.t < MISS_TTL)) return got;
  return new Promise((resolve) => { queue.push({ title, resolve }); pump(); });
}

browser.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === "hck-art" && typeof msg.title === "string") return lookup(msg.title);
  if (msg && msg.type === "hck-status")
    return browser.permissions.contains({ origins: ["https://store.steampowered.com/*"] }).then((ok) => ({ steam: ok }));
});
