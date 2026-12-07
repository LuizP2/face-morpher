// WebGL2: vídeo de fundo + malhas deformadas por cima + overlay de debug.
// Um único vertex shader para tudo: posição em pixels do vídeo -> clip space (cover + espelho).
import { videoToClip, type Viewport } from './coords';
import type { MeshLayout } from './mesh';

const VS = `#version 300 es
layout(location=0) in vec2 aPos;
layout(location=1) in vec2 aTex;
uniform vec4 uMap;
uniform vec2 uVideo;
uniform float uPointSize;
out vec2 vTex;
void main() {
  gl_Position = vec4(aPos * uMap.xy + uMap.zw, 0.0, 1.0);
  vTex = aTex / uVideo;
  gl_PointSize = uPointSize;
}`;

const FS_TEX = `#version 300 es
precision mediump float;
in vec2 vTex;
uniform sampler2D uTex;
out vec4 o;
void main() { o = texture(uTex, vTex); }`;

const FS_COLOR = `#version 300 es
precision mediump float;
uniform vec4 uColor;
uniform bool uRound;
out vec4 o;
void main() {
  if (uRound) {
    float d = length(gl_PointCoord - 0.5);
    if (d > 0.5) discard;
    o = vec4(uColor.rgb, uColor.a * smoothstep(0.5, 0.35, d));
  } else {
    o = uColor;
  }
}`;

export interface FaceMesh {
  vertices: Float32Array;
  triangles: Uint16Array;
}

export type RGBA = [number, number, number, number];

export interface Marker {
  x: number;
  y: number;
  /** diâmetro em px CSS */
  size: number;
  color: RGBA;
}

interface Program {
  prog: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}

export class Renderer {
  private gl!: WebGL2RenderingContext;
  private tex!: Program;
  private color!: Program;
  private vbo!: WebGLBuffer;
  private ibo!: WebGLBuffer;
  private videoTex!: WebGLTexture;
  private layout: MeshLayout | null = null;
  private dpr = 1;
  lost = false;

  constructor(private readonly canvas: HTMLCanvasElement) {
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.lost = true;
    });
    canvas.addEventListener('webglcontextrestored', () => this.init());
    this.init();
  }

  private init(): void {
    const gl = this.canvas.getContext('webgl2', { alpha: false, antialias: false, premultipliedAlpha: false });
    if (!gl) throw new Error('WebGL2 não suportado neste navegador.');
    this.gl = gl;
    this.tex = this.program(FS_TEX, ['uMap', 'uVideo', 'uPointSize', 'uTex']);
    this.color = this.program(FS_COLOR, ['uMap', 'uVideo', 'uPointSize', 'uColor', 'uRound']);
    this.vbo = gl.createBuffer()!;
    this.ibo = gl.createBuffer()!;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
    gl.enableVertexAttribArray(0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
    this.videoTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.videoTex);
    for (const [k, v] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
      [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ]) {
      gl.texParameteri(gl.TEXTURE_2D, k, v);
    }
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    this.lost = false;
  }

  private program(fs: string, uniforms: string[]): Program {
    const gl = this.gl;
    const prog = gl.createProgram()!;
    for (const [type, src] of [
      [gl.VERTEX_SHADER, VS],
      [gl.FRAGMENT_SHADER, fs],
    ] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      gl.attachShader(prog, s);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'link');
    return { prog, u: Object.fromEntries(uniforms.map((n) => [n, gl.getUniformLocation(prog, n)])) };
  }

  /** Ajusta o tamanho do buffer de desenho ao tamanho CSS do canvas. */
  resize(cssW: number, cssH: number, dpr: number): void {
    this.dpr = dpr;
    const w = Math.max(1, Math.round(cssW * dpr));
    const h = Math.max(1, Math.round(cssH * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  private use(p: Program, vp: Viewport, pointSize = 1): void {
    const gl = this.gl;
    gl.useProgram(p.prog);
    gl.uniform4fv(p.u.uMap, videoToClip(vp));
    gl.uniform2f(p.u.uVideo, vp.videoWidth, vp.videoHeight);
    gl.uniform1f(p.u.uPointSize, pointSize * this.dpr);
  }

  private setColor(c: RGBA, round: boolean): void {
    this.gl.uniform4fv(this.color.u.uColor, c);
    this.gl.uniform1i(this.color.u.uRound, round ? 1 : 0);
  }

  private upload(data: Float32Array): void {
    this.gl.bufferData(this.gl.ARRAY_BUFFER, data, this.gl.STREAM_DRAW);
  }

  private setIndices(idx: Uint16Array): void {
    this.gl.bufferData(this.gl.ELEMENT_ARRAY_BUFFER, idx, this.gl.STREAM_DRAW);
  }

  /**
   * Desenha um frame. `meshes` traz, por rosto, os vértices intercalados [x,y,u,v] e os
   * triângulos a desenhar (só os deformados: os outros são idênticos ao vídeo e, se fossem
   * desenhados, cobririam a deformação de um rosto vizinho).
   * `debugMeshes` desenha arestas e landmarks; `markers` são os indicadores de pinça.
   */
  draw(
    video: TexImageSource,
    vp: Viewport,
    layout: MeshLayout | null,
    meshes: FaceMesh[],
    showDebug: boolean,
    markers: Marker[],
  ): void {
    if (this.lost) return;
    const gl = this.gl;
    this.layout = layout;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!vp.videoWidth || !vp.videoHeight) return;

    gl.bindTexture(gl.TEXTURE_2D, this.videoTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);

    // 1) vídeo inteiro
    this.use(this.tex, vp);
    const W = vp.videoWidth;
    const H = vp.videoHeight;
    this.upload(Float32Array.of(0, 0, 0, 0, W, 0, W, 0, 0, H, 0, H, W, H, W, H));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // 2) malhas deformadas por cima
    if (this.layout && meshes.length) {
      for (const m of meshes) {
        if (!m.triangles.length) continue;
        this.setIndices(m.triangles);
        this.upload(m.vertices);
        gl.drawElements(gl.TRIANGLES, m.triangles.length, gl.UNSIGNED_SHORT, 0);
      }
    }

    // 3) overlay
    gl.enable(gl.BLEND);
    if (showDebug && this.layout && meshes.length) {
      this.use(this.color, vp, 2.5);
      this.setIndices(this.layout.edges);
      for (const { vertices: m } of meshes) {
        this.upload(m);
        this.setColor([0.2, 1, 0.6, 0.35], false);
        gl.drawElements(gl.LINES, this.layout.edges.length, gl.UNSIGNED_SHORT, 0);
        this.setColor([1, 0.9, 0.2, 0.9], true);
        gl.drawArrays(gl.POINTS, 0, m.length / 4);
      }
    }
    if (markers.length) {
      this.use(this.color, vp);
      for (const mk of markers) {
        gl.uniform1f(this.color.u.uPointSize, mk.size * this.dpr);
        this.setColor(mk.color, true);
        this.upload(Float32Array.of(mk.x, mk.y, 0, 0));
        gl.drawArrays(gl.POINTS, 0, 1);
      }
    }
    gl.disable(gl.BLEND);
  }
}
