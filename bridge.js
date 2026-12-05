/* Relays artwork lookups between the classic keys page and the background script. */
window.addEventListener("message", async (e) => {
  if (e.source !== window || !e.data || e.data.hck !== "art-req") return;
  const { id, title } = e.data;
  let result = { miss: true };
  try { result = (await browser.runtime.sendMessage({ type: "hck-art", title })) || result; } catch {}
  window.postMessage({ hck: "art-res", id, result }, location.origin);
});
