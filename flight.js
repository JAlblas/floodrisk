// The camera flight over Holbæk harbour while the sea rises (3D view, for the launch video).
// `seek(seconds)` draws any moment, so it can be played live or recorded frame by frame
// (scripts/record-flight.mjs). No counts of homes reached: above 2.9 m they include Lammefjord (P-17).
// The ending shows the whole area with the sea back down: one level on every coast says nothing about
// a storm there, and at 3.1 m Lammefjord would fill.
const FLIGHT = {
  // t in seconds; level = water level in metres.
  keys: [
    { t: 0, center: [11.7215, 55.7235], zoom: 13.9, pitch: 60, bearing: 205, level: 1.0 },
    { t: 6, center: [11.7175, 55.7200], zoom: 15.1, pitch: 64, bearing: 190, level: 1.0 },
    { t: 13, center: [11.7160, 55.7192], zoom: 15.6, pitch: 65, bearing: 155, level: 2.0 },
    { t: 17, center: [11.7165, 55.7190], zoom: 15.6, pitch: 65, bearing: 135, level: 2.0 },
    { t: 26, center: [11.7180, 55.7188], zoom: 15.2, pitch: 62, bearing: 80, level: 3.1 },
    { t: 32, center: [11.7180, 55.7195], zoom: 14.3, pitch: 58, bearing: 40, level: 3.1 },
    { t: 39, center: [11.58, 55.755], zoom: 9.6, pitch: 20, bearing: 0, level: 1.0 },
    { t: 42, center: [11.58, 55.755], zoom: 9.6, pitch: 20, bearing: 0, level: 1.0 },
  ],
  area: [36.5, 38.5],  // the outline of the mapped area fades in between these seconds
  // Shown while the water stands at a level, from second `from`; `title` replaces the level. {homes} = homes on the map.
  captions: [
    { level: 2.0, text: "About the level of storm Bodil, December 2013" },
    { level: 3.1, text: "A storm like Bodil in 2120, with a higher sea" },
    { level: 1.0, from: 38, title: "Holbæk and Odsherred", text: "{homes} homes on one map" },
  ],
};

class Flight {
  // view: { map, homes, flood (FloodLayer), setStep(index), setArea(0 to 1), done() }
  constructor(view, box) { this.view = view; this.box = box; this.end = FLIGHT.keys[FLIGHT.keys.length - 1].t; }

  // Smooth through every key (Catmull-Rom); the level eases between keys and never overshoots.
  at(t) {
    const K = FLIGHT.keys, i = Math.max(0, K.findIndex((k, j) => j === K.length - 1 || t < K[j + 1].t));
    const j = Math.min(i, K.length - 2), a = K[j], b = K[j + 1];
    const p = K[Math.max(0, j - 1)], n = K[Math.min(K.length - 1, j + 2)];
    const h = b.t - a.t, u = Math.min(1, Math.max(0, (t - a.t) / h)), e = u * u * (3 - 2 * u);
    const slope = (x, y, f) => (y === x ? 0 : (f(y) - f(x)) / (y.t - x.t));
    const spline = (f) => {
      const m0 = p === a ? 0 : slope(p, b, f), m1 = n === b ? 0 : slope(a, n, f), u2 = u * u, u3 = u2 * u;
      return (2 * u3 - 3 * u2 + 1) * f(a) + (u3 - 2 * u2 + u) * h * m0 + (3 * u2 - 2 * u3) * f(b) + (u3 - u2) * h * m1;
    };
    return { center: [spline((k) => k.center[0]), spline((k) => k.center[1])], zoom: spline((k) => k.zoom),
      pitch: spline((k) => k.pitch), bearing: spline((k) => k.bearing), level: a.level + (b.level - a.level) * e };
  }

  seek(t) {
    const { map, flood, setStep } = this.view, s = this.at(t), steps = flood.meta.steps_m;
    const x = (s.level - steps[0]) / (steps[1] - steps[0]);
    setStep(Math.floor(x + 1e-6));                 // buildings change colour at whole steps
    flood.shown = flood.target = x + 1;            // the water itself rises smoothly
    map.jumpTo({ center: s.center, zoom: s.zoom, pitch: s.pitch, bearing: s.bearing });
    this.view.setArea(Math.min(1, Math.max(0, (t - FLIGHT.area[0]) / (FLIGHT.area[1] - FLIGHT.area[0]))));
    map.triggerRepaint();
    const cap = FLIGHT.captions.find((c) => t >= (c.from || 0) && Math.abs(c.level - s.level) < 0.005);
    this.box.querySelector("b").textContent = cap && cap.title ? cap.title : `Sea level +${(cap ? cap.level : Math.floor(s.level * 10 + 1e-6) / 10).toFixed(1)} m`;
    this.box.querySelector("span").textContent = cap ? cap.text.replace("{homes}", this.view.homes.toLocaleString("en")) : "";
  }

  // Resolves when every tile of this moment is drawn (recording).
  frame(t) {
    const { map, flood } = this.view;
    this.seek(t);
    return new Promise((ok) => {
      const check = () => {
        // Only tiles in view: one that loaded after the camera left is never drawn, so it never gets ready.
        const busy = flood.visible().some(([z, x, y]) => { const e = flood.tiles.get(`${z}/${x}/${y}`); return !e || e.loading || e.img; });
        if (map.loaded() && map.areTilesLoaded() && !busy) ok(true); else { map.triggerRepaint(); setTimeout(check, 15); }
      };
      map.once("render", check);
    });
  }

  play() {
    let start = null;
    const tick = (now) => {
      if (!this.on) return;
      if (start === null) start = now;
      const t = (now - start) / 1000;
      this.seek(Math.min(t, this.end));
      if (t < this.end + 2) requestAnimationFrame(tick); else this.stop();
    };
    this.on = true;
    requestAnimationFrame(tick);
  }

  stop() { if (this.on) { this.on = false; this.view.done(); } }
}
