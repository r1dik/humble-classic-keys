/* Relays artwork lookups between the classic keys page and the background script. */
window.addEventListener("message", async (e) => {
  if (e.source !== window || !e.data) return;
  if (e.data.hck === "art-ping") {
    let status = { steam: false };
    try { status = (await browser.runtime.sendMessage({ type: "hck-status" })) || status; } catch {}
    window.postMessage({ hck: "art-pong", steam: !!status.steam }, location.origin);
    return;
  }
  if (e.data.hck !== "art-req") return;
  const { id, title } = e.data;
  let result = { miss: true };
  try { result = (await browser.runtime.sendMessage({ type: "hck-art", title })) || result; } catch {}
  window.postMessage({ hck: "art-res", id, result }, location.origin);
});
