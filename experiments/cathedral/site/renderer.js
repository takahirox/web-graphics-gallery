const vertex = `#version 300 es
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.);
  gl_Position = vec4(p, 0., 1.);
}`;

async function resource(name) {
  const response = await fetch(name);
  if (!response.ok) throw Error(`Could not load ${name}`);
  return response;
}

async function geometry() {
  try {
    const bytes = await (await resource('scene.wasm')).arrayBuffer();
    const { instance } = await WebAssembly.instantiate(bytes);
    const wasm = instance.exports;
    wasm._initialize();
    const rows = wasm.build();
    if (rows < 1 || rows > 511) throw Error('Invalid scene size');
    return new Float32Array(wasm.memory.buffer, wasm.nodes(), rows * 12);
  } catch (cause) {
    throw Error(
      'The WebAssembly scene could not be built. Check your connection and WebAssembly support.',
      { cause },
    );
  }
}

function program(gl, fragment) {
  const id = gl.createProgram();
  for (const [type, code] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, code);
    gl.compileShader(shader);
    gl.attachShader(id, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(id);
  if (!gl.getProgramParameter(id, gl.LINK_STATUS)) {
    const log = gl
      .getAttachedShaders(id)
      .map((s) => gl.getShaderInfoLog(s))
      .join('\n');
    throw Error('Shader error ' + log + gl.getProgramInfoLog(id));
  }
  const uniforms = {};
  const count = gl.getProgramParameter(id, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i++) {
    const { name } = gl.getActiveUniform(id, i);
    uniforms[name] = gl.getUniformLocation(id, name);
  }
  return { id, uniforms };
}

function texture(gl) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  for (const param of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
    gl.texParameteri(gl.TEXTURE_2D, param, gl.NEAREST);
  for (const param of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
    gl.texParameteri(gl.TEXTURE_2D, param, gl.CLAMP_TO_EDGE);
  return tex;
}

function halton(i, base) {
  let value = 0,
    f = 1;
  while (i) {
    f /= base;
    value += f * (i % base);
    i = Math.floor(i / base);
  }
  return value - 0.5;
}

export async function renderer(gl) {
  const [nodes, traceSource, filmSource] = await Promise.all([
    geometry(),
    ...['trace.frag', 'film.frag'].map(async (name) => (await resource(name)).text()),
  ]);
  const trace = program(gl, traceSource);
  gl.useProgram(trace.id);
  gl.uniform1i(trace.uniforms.tree, 1);
  gl.activeTexture(gl.TEXTURE1);
  texture(gl);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 3, nodes.length / 12, 0, gl.RGBA, gl.FLOAT, nodes);
  gl.activeTexture(gl.TEXTURE0);
  const film = program(gl, filmSource);
  const buffers = [0, 1].map(() => ({ tex: texture(gl), fbo: gl.createFramebuffer() }));
  const hdr = gl.getExtension('EXT_color_buffer_float');
  let width,
    height,
    frame = 0,
    samples = 0;

  function resize(w, h) {
    gl.canvas.width = width = w;
    gl.canvas.height = height = h;
    gl.viewport(0, 0, w, h);
    for (const { tex, fbo } of buffers) {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        hdr ? gl.RGBA16F : gl.RGBA8,
        w,
        h,
        0,
        gl.RGBA,
        hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
        null,
      );
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
        throw Error('Could not allocate the WebGL frame buffers.');
    }
    samples = 0;
  }

  function draw([w, h], view, changed) {
    if (width !== w || height !== h) resize(w, h);
    samples = changed ? 1 : Math.min(samples + 1, 32);
    const input = buffers[frame % 2],
      output = buffers[++frame % 2];
    gl.bindFramebuffer(gl.FRAMEBUFFER, output.fbo);
    gl.bindTexture(gl.TEXTURE_2D, input.tex);
    gl.useProgram(trace.id);
    gl.uniform2f(trace.uniforms.size, w, h);
    gl.uniform2f(trace.uniforms.jitter, halton(frame, 2), halton(frame, 3));
    gl.uniform1f(trace.uniforms.samples, samples);
    gl.uniform3fv(trace.uniforms.eye, view.eye);
    gl.uniform3fv(trace.uniforms.target, view.target);
    const angle = (view.sun * Math.PI) / 180;
    gl.uniform3f(trace.uniforms.sun, -0.84 * Math.cos(angle), 0.542586, 0.84 * Math.sin(angle));
    gl.uniform1f(trace.uniforms.dispersion, view.dispersion);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, output.tex);
    gl.useProgram(film.id);
    gl.uniform2f(film.uniforms.size, w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return samples;
  }
  return { draw, rows: nodes.length / 12 };
}
