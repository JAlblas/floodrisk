// Fills contact details, price and payment link from data/site.json (config/site.yaml via
// export-map / export-site). Empty values stay visibly marked: export-site blocks publishing them.
(async function () {
  "use strict";
  const all = (sel) => document.querySelectorAll(sel);
  const missing = (el) => { el.textContent = "[udfyldes]"; el.classList.add("missing"); };
  let s = null;
  try {
    const r = await fetch("data/site.json", { cache: "no-cache" });
    if (r.ok) s = await r.json();
  } catch (_) { /* placeholders below */ }
  const who = (s && s.controller) || {};
  const values = {
    name: who.name, address: who.address, provider: s && s.payment_provider,
    cvr: who.cvr ? "CVR " + who.cvr : "",
    price: s && s.price_dkk ? new Intl.NumberFormat("da-DK").format(s.price_dkk) + " kr." : "",
  };
  all("[data-site]").forEach((el) => {
    const v = values[el.dataset.site];
    if (v) el.textContent = v;
    else if (el.hasAttribute("data-optional")) el.hidden = true;
    else missing(el);
  });
  all("[data-site-email]").forEach((el) => {
    if (!who.email) { missing(el); return; }
    const a = document.createElement("a");
    a.href = "mailto:" + who.email;
    a.textContent = who.email;
    el.replaceChildren(a);
  });
  const open = !!(s && /^https:\/\//.test(s.payment_url || ""));
  all("[data-when]").forEach((el) => { el.hidden = (el.dataset.when === "open") !== open; });
  all("a[data-buy]").forEach((el) => { if (open) el.href = s.payment_url; });
  all("a[data-sample]").forEach((el) => {
    if (s && s.sample_id) el.href = "report.html?id=" + encodeURIComponent(s.sample_id);
    else el.closest("[data-sample-block]").hidden = true;
  });
})();
