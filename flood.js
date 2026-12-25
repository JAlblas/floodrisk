// Draws the sea at any water level from one tile set (written by `lavland export-flood`):
// red = 1 + index of the first step that floods a pixel, green = its ground height,
// blue = 1 behind a dike (one colour, no depth).
// A MapLibre custom layer, so moving the slider changes one number on the graphics card
// and loads nothing. In 2D it lies on the map; in 3D it is a flat surface at the water level,
// so the terrain and the buildings stick out of it (`relief`: metres are drawn x exaggeration).
class FloodLayer {
  constructor(meta, base) {
    this.id = "flood"; this.type = "custom"; this.renderingMode = "3d";
    this.relief = null;            // { exaggeration } in the 3D view
    this.meta = meta; this.base = base;
    this.known = new Set(meta.tiles);
    this.tiles = new Map();        // "z/x/y" -> { tex } | { loading } | { failed }
    this.shown = 0; this.target = 0; this.opacity = 0.8; this.last = null;
  }

  // index of the step to show, or null for no water. `animate`: let the water rise or fall to it.
  setStep(index, animate) {
    this.target = index === null ? 0 : index + 1;
    if (!animate || index === null || this.shown === 0) this.shown = this.target;
    if (this.map) this.map.triggerRepaint();
  }

  onAdd(map, gl) {
    this.map = map;
    if (this.gl === gl && gl.isProgram(this.program)) return;   // back after a basemap switch
    this.gl = gl;
    this.tiles.clear();
    const m = this.meta, f = (v) => Number(v).toFixed(4);
    const rgb = m.depth_bands.map((b) => `vec3(${b.rgb.map((c) => f(c / 255)).join(",")})`);
    const vs = `attribute vec2 p; uniform mat4 u; uniform vec3 part; uniform float height; varying vec2 uv;
      void main() { uv = part.xy + p * part.z; gl_Position = u * vec4(p, height, 1.0); }`;
    const fs = `precision highp float;
      uniform sampler2D t; uniform float step1; uniform float opacity; varying vec2 uv;
      vec4 cell(vec2 c) {
        vec4 v = texture2D(t, (clamp(c, 0.0, 255.0) + 0.5) / 256.0);
        float first = floor(v.r * 255.0 + 0.5);
        if (first < 0.5) return vec4(0.0);
        float a = clamp(step1 - first + 1.0, 0.0, 1.0);          // fades in as the water arrives
        float level = ${f(m.steps_m[0])} + (max(step1, first) - 1.0) * ${f(m.steps_m[1] - m.steps_m[0])};
        float depth = level - (${f(m.ground.min_m)} + floor(v.g * 255.0 + 0.5) * ${f(m.ground.step_m)}) + 0.0001;
        vec3 c3 = depth < ${f(m.depth_bands[1].from_m)} ? ${rgb[0]} : depth < ${f(m.depth_bands[2].from_m)} ? ${rgb[1]}
          : depth < ${f(m.depth_bands[3].from_m)} ? ${rgb[2]} : ${rgb[3]};
        if (v.b > 0.0) c3 = vec3(${m.behind_dike.rgb.map((c) => f(c / 255)).join(",")});
        return vec4(c3 * a, a);
      }
      void main() {                                              // smooth edges when zoomed in
        vec2 q = uv * 256.0 - 0.5, i = floor(q), w = q - i;
        vec4 c = mix(mix(cell(i), cell(i + vec2(1.0, 0.0)), w.x),
                     mix(cell(i + vec2(0.0, 1.0)), cell(i + vec2(1.0, 1.0)), w.x), w.y);
        gl_FragColor = c * opacity;
      }`;
    const shader = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error("flood layer: " + gl.getShaderInfoLog(s));
      return s;
    };
    this.program = gl.createProgram();
    gl.attachShader(this.program, shader(gl.VERTEX_SHADER, vs));
    gl.attachShader(this.program, shader(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(this.program);
    this.at = gl.getAttribLocation(this.program, "p");
    this.un = Object.fromEntries(["u", "part", "t", "step1", "opacity", "height"].map((n) => [n, gl.getUniformLocation(this.program, n)]));
    this.quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  }

  load(key) {
    const entry = { loading: true };
    this.tiles.set(key, entry);
    fetch(`${this.base}/${key}.png?v=${encodeURIComponent(this.meta.generated_at)}`)
      .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.blob(); })
      // The numbers must arrive exactly as stored: no colour management, no alpha.
      .then((b) => createImageBitmap(b, { premultiplyAlpha: "none", colorSpaceConversion: "none" }))
      .then((img) => { entry.img = img; entry.loading = false; this.map.triggerRepaint(); })
      .catch((e) => { entry.loading = false; entry.failed = true; console.warn(`flood tile ${key}: ${e.message}`); });
    return entry;
  }

  texture(entry) {
    if (entry.tex || !entry.img) return entry.tex;
    const gl = this.gl;
    entry.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, entry.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, entry.img);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    entry.img.close(); entry.img = null;
    return entry.tex;
  }

  // 3D: small tiles near the middle of the view, larger ones towards the horizon.
  visible3d() {
    const { min_zoom: z0, max_zoom: z1 } = this.meta, map = this.map;
    const world = 512 * 2 ** map.getZoom(), c = maplibregl.MercatorCoordinate.fromLngLat(map.getCenter());
    const b = map.getBounds(), nw = maplibregl.MercatorCoordinate.fromLngLat(b.getNorthWest());
    const se = maplibregl.MercatorCoordinate.fromLngLat(b.getSouthEast()), out = [];
    const near = map.getCanvas().clientHeight;
    const walk = (z, x, y) => {
      const k = 1 / 2 ** z;
      if ((x + 1) * k < nw.x || x * k > se.x || (y + 1) * k < nw.y || y * k > se.y) return;
      if (!this.known.has(`${z}/${x}/${y}`)) return;
      const dx = Math.max(x * k - c.x, 0, c.x - (x + 1) * k), dy = Math.max(y * k - c.y, 0, c.y - (y + 1) * k);
      const far = Math.max(1, Math.hypot(dx, dy) * world / near);
      if (z >= z1 || k * world / far <= 400) { out.push([z, x, y]); return; }
      for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) walk(z + 1, 2 * x + i, 2 * y + j);
    };
    for (const key of this.known) { const [z, x, y] = key.split("/").map(Number); if (z === z0) walk(z, x, y); }
    return out;
  }

  visible() {
    if (this.relief) return this.visible3d();
    const { min_zoom: z0, max_zoom: z1 } = this.meta;
    const z = Math.max(z0, Math.min(z1, Math.round(this.map.getZoom() + 1))), n = 2 ** z;  // 256 px tiles
    const b = this.map.getBounds();
    const tx = (lon) => Math.floor((lon + 180) / 360 * n);
    const ty = (lat) => { const r = lat * Math.PI / 180; return Math.floor((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2 * n); };
    const out = [];
    for (let x = tx(b.getWest()); x <= tx(b.getEast()); x++) {
      for (let y = ty(b.getNorth()); y <= ty(b.getSouth()); y++) if (this.known.has(`${z}/${x}/${y}`)) out.push([z, x, y]);
    }
    return out;
  }

  render(gl, matrix) {
    const now = performance.now(), dt = this.last === null ? 16 : Math.min(100, now - this.last);
    this.last = now;
    if (this.shown !== this.target) {
      const gap = this.target - this.shown;                      // steps; far jumps go faster
      const move = Math.sign(gap) * Math.max(0.003, Math.abs(gap) * 0.006) * dt;
      this.shown = Math.abs(move) >= Math.abs(gap) ? this.target : this.shown + move;
      this.map.triggerRepaint();
    } else this.last = null;
    if (this.shown === 0) return;
    gl.useProgram(this.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.enableVertexAttribArray(this.at);
    gl.vertexAttribPointer(this.at, 2, gl.FLOAT, false, 0, 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(this.un.t, 0);
    gl.uniform1f(this.un.step1, this.shown);
    gl.uniform1f(this.un.opacity, this.opacity);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    let z3 = 0;
    if (this.relief) {                                           // MapLibre measures heights from the ground at the centre
      const step = this.meta.steps_m[1] - this.meta.steps_m[0];
      const level = this.meta.steps_m[0] + (Math.max(1, this.shown) - 1) * step;
      z3 = (level * this.relief.exaggeration - (this.map.transform.elevation || 0)) *
        maplibregl.MercatorCoordinate.fromLngLat(this.map.getCenter()).meterInMercatorCoordinateUnits();
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(false);
    } else gl.disable(gl.DEPTH_TEST);
    gl.uniform1f(this.un.height, z3);
    gl.disable(gl.STENCIL_TEST); gl.disable(gl.CULL_FACE);
    const used = new Set();
    for (const [z, x, y] of this.visible()) {
      // The tile itself, or while it loads the part of a loaded tile above it.
      let hit = null;
      for (let up = 0; z - up >= this.meta.min_zoom && !hit; up++) {
        const key = `${z - up}/${x >> up}/${y >> up}`;
        const e = this.tiles.get(key) || (up === 0 ? this.load(key) : null);
        if (e) used.add(key);
        const tex = e && this.texture(e);
        if (tex) hit = { tex, up };
      }
      if (!hit) continue;
      const s = 1 / 2 ** hit.up, k = 1 / 2 ** z;
      gl.uniform3f(this.un.part, (x & (2 ** hit.up - 1)) * s, (y & (2 ** hit.up - 1)) * s, s);
      // Tile corner put into the matrix here, in double precision: 32-bit floats would shake
      // by metres at street zoom.
      const m = matrix, u = new Float32Array(16);
      for (let r = 0; r < 4; r++) {
        u[r] = m[r] * k; u[4 + r] = m[4 + r] * k; u[8 + r] = m[8 + r];
        u[12 + r] = m[r] * x * k + m[4 + r] * y * k + m[12 + r];
      }
      gl.uniformMatrix4fv(this.un.u, false, u);
      gl.bindTexture(gl.TEXTURE_2D, hit.tex);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    // Keep at most ~200 textures (about 50 MB); drop the ones not on screen first.
    for (const [key, e] of this.tiles) {
      if (this.tiles.size <= 200) break;
      if (used.has(key) || e.loading) continue;
      if (e.tex) gl.deleteTexture(e.tex);
      this.tiles.delete(key);
    }
  }
}
