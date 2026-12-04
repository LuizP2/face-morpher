// One Euro Filter (Casiez et al. 2012), aplicado coordenada a coordenada em arrays de landmarks.

export interface EuroParams {
  minCutoff: number;
  beta: number;
  dCutoff: number;
}

const alpha = (cutoff: number, dt: number): number => {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
};

/**
 * Filtra N valores escalares em paralelo (ex.: 478*3 coordenadas).
 * Os parâmetros são lidos a cada chamada, então mudar no painel vale na hora.
 */
export class OneEuroArray {
  private x: Float32Array | null = null;
  private dx: Float32Array | null = null;
  private lastT = 0;

  constructor(private readonly params: () => EuroParams) {}

  reset(): void {
    this.x = null;
  }

  /** t em milissegundos. Retorna um array novo (não altera a entrada). */
  filter(value: Float32Array, t: number): Float32Array {
    if (!this.x || !this.dx || this.x.length !== value.length) {
      this.x = Float32Array.from(value);
      this.dx = new Float32Array(value.length);
      this.lastT = t;
      return Float32Array.from(value);
    }
    if (t <= this.lastT) return Float32Array.from(this.x); // timestamp repetido
    const { minCutoff, beta, dCutoff } = this.params();
    const dt = (t - this.lastT) / 1000;
    this.lastT = t;
    const aD = alpha(dCutoff, dt);
    const { x, dx } = this;
    const out = new Float32Array(value.length);
    for (let i = 0; i < value.length; i++) {
      const rawD = (value[i] - x[i]) / dt;
      dx[i] += aD * (rawD - dx[i]);
      const a = alpha(minCutoff + beta * Math.abs(dx[i]), dt);
      x[i] += a * (value[i] - x[i]);
      out[i] = x[i];
    }
    return out;
  }
}
