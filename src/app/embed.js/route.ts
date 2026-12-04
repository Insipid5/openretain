/**
 * The embed script. Add it once:  <script src="https://<your-openretain>/embed.js" data-workspace="ws_..." defer></script>
 * Then any element with data-openretain-cancel data-customer="cus_..." data-hash="<hmac>" [data-subscription] [data-locale]
 * opens the cancel flow in a modal. OpenRetain.open({ customer, hash, subscription, locale }) does the same from code.
 * When the modal closes (the customer clicks Done, the X, Escape or the backdrop) the page gets a window "openretain"
 * CustomEvent with detail "saved", "canceled" (how the flow ended) or "close" (left without a decision).
 */
const SCRIPT = String.raw`(function () {
  if (window.OpenRetain) return;
  var me = document.currentScript || document.querySelector('script[src*="/embed.js"][data-workspace]');
  var origin = new URL(me.src).origin;
  var workspace = me.getAttribute("data-workspace");
  var overlay = null;
  var outcome = null;
  function close(evt) {
    if (overlay) { overlay.remove(); overlay = null; document.documentElement.style.overflow = ""; }
    window.dispatchEvent(new CustomEvent("openretain", { detail: outcome || evt || "close" }));
    outcome = null;
  }
  function open(o) {
    if (!o || !o.customer || !o.hash) { console.error("OpenRetain: pass customer (cus_...) and hash"); return; }
    if (overlay) return;
    var q = new URLSearchParams({ w: workspace, c: o.customer, h: o.hash });
    if (o.subscription) q.set("s", o.subscription);
    if (o.locale) q.set("locale", o.locale);
    overlay = document.createElement("div");
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.style.cssText = "position:fixed;inset:0;z-index:2147483646;background:rgba(10,20,36,.55);display:flex;align-items:center;justify-content:center;padding:12px";
    var frame = document.createElement("iframe");
    frame.src = origin + "/flow/start?" + q.toString();
    frame.title = "Cancel subscription";
    frame.style.cssText = "width:min(560px,100%);height:min(680px,100%);border:0;border-radius:14px;background:transparent";
    overlay.appendChild(frame);
    overlay.addEventListener("click", function (e) { if (e.target === overlay) close("close"); });
    document.documentElement.style.overflow = "hidden";
    document.body.appendChild(overlay);
  }
  window.addEventListener("message", function (e) {
    if (e.origin !== origin || !e.data || e.data.source !== "openretain") return;
    // The end screens say what happened and close on Done; the outcome is reported when the modal closes.
    if (e.data.event === "close") close("close");
    else outcome = e.data.event;
  });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && overlay) close("close"); });
  document.addEventListener("click", function (e) {
    var el = e.target && e.target.closest && e.target.closest("[data-openretain-cancel]");
    if (!el) return;
    e.preventDefault();
    open({ customer: el.getAttribute("data-customer"), hash: el.getAttribute("data-hash"), subscription: el.getAttribute("data-subscription"), locale: el.getAttribute("data-locale") });
  });
  window.OpenRetain = { open: open, close: close };
})();`;

export function GET() {
  return new Response(SCRIPT, {
    headers: {
      "content-type": "application/javascript; charset=utf-8",
      "cache-control": "public, max-age=300",
      // Loaded cross-origin by your app's pages.
      "cross-origin-resource-policy": "cross-origin",
      "access-control-allow-origin": "*",
    },
  });
}
