/**
 * The embed script. Add it once:  <script src="https://<your-openretain>/embed.js" data-workspace="ws_..." defer></script>
 * Then any element with data-openretain-cancel data-customer="cus_..." data-hash="<hmac>" [data-subscription] [data-locale]
 * opens the cancel flow in a modal. OpenRetain.open({ customer, hash, subscription, locale }) does the same from code.
 * When the modal closes (the customer clicks Done, the X, Escape or the backdrop) the page gets a window "openretain"
 * CustomEvent with detail "saved", "canceled" (how the flow ended) or "close" (left without a decision).
 *
 * Fallback: when OpenRetain does not answer, the customer can still cancel. Give the fallback URL (your Stripe customer
 * portal link or your own cancel page) as data-fallback-url on the script tag or the button, or make the button an
 * <a href="<fallback>">: if the cancel page has not reported that it loaded within data-timeout ms (default 4000), the
 * modal closes and the browser goes to the fallback URL (a window "openretain" event with detail "fallback" fires
 * first). If embed.js itself cannot load, a link button simply opens its href.
 *
 * Payment banner: an element with data-openretain-banner data-customer="cus_..." data-hash="<hmac>" (or
 * OpenRetain.banner({ customer, hash, target, text, button })) shows a dismissible notice with the update-card link while
 * that customer has a failed payment that is still open, and stays empty otherwise. {amount} in text is replaced.
 */
const SCRIPT = String.raw`(function () {
  if (window.OpenRetain) return;
  var me = document.currentScript || document.querySelector('script[src*="/embed.js"][data-workspace]');
  var origin = new URL(me.src).origin;
  var workspace = me.getAttribute("data-workspace");
  var defaultFallback = me.getAttribute("data-fallback-url");
  var defaultTimeout = Number(me.getAttribute("data-timeout")) || 4000;
  var overlay = null;
  var outcome = null;
  var watchdog = null;
  function safeUrl(u) {
    try { var x = new URL(u, location.href); return x.protocol === "https:" || x.protocol === "http:" ? x.href : null; } catch (e) { return null; }
  }
  function close(evt) {
    if (watchdog) { clearTimeout(watchdog); watchdog = null; }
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
    // The cancel page says "ready" when it has loaded. Without that in time, OpenRetain is down or unreachable:
    // the customer goes to the fallback URL, so cancelling never depends on OpenRetain being up.
    var fallback = safeUrl(o.fallback || defaultFallback || "");
    if (fallback) {
      watchdog = setTimeout(function () {
        watchdog = null;
        if (overlay) { overlay.remove(); overlay = null; document.documentElement.style.overflow = ""; }
        window.dispatchEvent(new CustomEvent("openretain", { detail: "fallback" }));
        location.assign(fallback);
      }, Number(o.timeout) || defaultTimeout);
    }
  }
  window.addEventListener("message", function (e) {
    if (e.origin !== origin || !e.data || e.data.source !== "openretain") return;
    // The end screens say what happened and close on Done; the outcome is reported when the modal closes.
    if (e.data.event === "ready") { if (watchdog) { clearTimeout(watchdog); watchdog = null; } }
    else if (e.data.event === "close") close("close");
    else if (e.data.event === "saved" || e.data.event === "canceled") outcome = e.data.event;
  });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && overlay) close("close"); });
  document.addEventListener("click", function (e) {
    var el = e.target && e.target.closest && e.target.closest("[data-openretain-cancel]");
    if (!el) return;
    e.preventDefault();
    var href = el.tagName === "A" ? el.getAttribute("href") : null;
    open({ customer: el.getAttribute("data-customer"), hash: el.getAttribute("data-hash"), subscription: el.getAttribute("data-subscription"), locale: el.getAttribute("data-locale"),
      fallback: el.getAttribute("data-fallback-url") || (href && href.charAt(0) !== "#" ? href : null), timeout: el.getAttribute("data-timeout") });
  });
  var BANNER_CSS = "display:flex;align-items:center;gap:12px;flex-wrap:wrap;box-sizing:border-box;width:100%;padding:10px 14px;background:#FFF4E5;color:#4A2A00;border:1px solid #F0C36D;border-radius:10px;font:14px/1.4 system-ui,sans-serif";
  function banner(o) {
    if (!o || !o.customer || !o.hash) { console.error("OpenRetain: pass customer (cus_...) and hash"); return Promise.resolve(null); }
    var q = new URLSearchParams({ w: workspace, c: o.customer, h: o.hash });
    return fetch(origin + "/api/banner?" + q.toString(), { credentials: "omit" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (s) {
        if (!s || !s.failing || typeof s.url !== "string" || s.url.indexOf(origin + "/u/") !== 0) return s;
        var key = "openretain-banner:" + s.invoice;
        try { if (sessionStorage.getItem(key)) return s; } catch (e) {}
        var target = typeof o.target === "string" ? document.querySelector(o.target) : o.target;
        var box = document.createElement("div");
        box.setAttribute("role", "status");
        box.setAttribute("data-openretain-banner-shown", "");
        box.style.cssText = BANNER_CSS + (target ? "" : ";position:fixed;top:12px;left:50%;transform:translateX(-50%);width:min(720px,calc(100% - 24px));z-index:2147483645;box-shadow:0 6px 24px rgba(10,20,36,.18)");
        var msg = document.createElement("span");
        msg.style.cssText = "flex:1 1 16rem";
        msg.textContent = (o.text || "Your last payment of {amount} did not go through. Update your card to keep your subscription.").replace("{amount}", s.amount);
        var link = document.createElement("a");
        link.href = s.url;
        link.target = "_blank";
        link.rel = "noopener";
        link.textContent = o.button || "Update card";
        link.style.cssText = "padding:6px 12px;border-radius:8px;background:#4A2A00;color:#fff;text-decoration:none;font-weight:600";
        var x = document.createElement("button");
        x.type = "button";
        x.setAttribute("aria-label", "Dismiss");
        x.textContent = "\u00d7";
        x.style.cssText = "border:0;background:transparent;color:inherit;font-size:20px;line-height:1;cursor:pointer;padding:0 4px";
        x.addEventListener("click", function () {
          try { sessionStorage.setItem(key, "1"); } catch (e) {}
          box.remove();
          window.dispatchEvent(new CustomEvent("openretain", { detail: "banner-dismissed" }));
        });
        box.appendChild(msg); box.appendChild(link); box.appendChild(x);
        if (target) target.appendChild(box); else document.body.appendChild(box);
        return s;
      })
      .catch(function () { return null; });
  }
  function banners() {
    document.querySelectorAll("[data-openretain-banner]").forEach(function (el) {
      if (el.getAttribute("data-openretain-banner") === "done") return;
      el.setAttribute("data-openretain-banner", "done");
      banner({ customer: el.getAttribute("data-customer"), hash: el.getAttribute("data-hash"), target: el, text: el.getAttribute("data-text"), button: el.getAttribute("data-button") });
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", banners); else banners();
  window.OpenRetain = { open: open, close: close, banner: banner };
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
