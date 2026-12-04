// Acesso à câmera: getUserMedia, troca frontal/traseira, erros legíveis.

export type Facing = 'user' | 'environment';

export type CameraErrorKind = 'insecure' | 'unsupported' | 'denied' | 'unavailable' | 'busy' | 'unknown';

export class CameraError extends Error {
  constructor(
    readonly kind: CameraErrorKind,
    message: string,
  ) {
    super(message);
  }
}

const MESSAGES: Record<CameraErrorKind, string> = {
  insecure: 'A câmera só funciona em HTTPS (ou localhost). Abra o endereço https:// mostrado pelo Vite.',
  unsupported: 'Este navegador não tem acesso à câmera. Tente o Chrome ou o Safari atualizados.',
  denied: 'Permissão da câmera negada. Libere a câmera nas configurações do site e tente de novo.',
  unavailable: 'Nenhuma câmera encontrada neste aparelho.',
  busy: 'A câmera está em uso por outro app ou aba. Feche-o e tente de novo.',
  unknown: 'Não foi possível abrir a câmera.',
};

export function toCameraError(e: unknown): CameraError {
  if (e instanceof CameraError) return e;
  const name = (e as { name?: string } | null)?.name ?? '';
  const kind: CameraErrorKind =
    name === 'NotAllowedError' || name === 'SecurityError'
      ? 'denied'
      : name === 'NotFoundError' || name === 'OverconstrainedError'
        ? 'unavailable'
        : name === 'NotReadableError' || name === 'AbortError'
          ? 'busy'
          : 'unknown';
  return new CameraError(kind, MESSAGES[kind]);
}

export interface CameraState {
  stream: MediaStream;
  facing: Facing;
  /** Espelhar (modo selfie): só na câmera frontal. */
  mirror: boolean;
}

export function stopStream(stream: MediaStream | null | undefined): void {
  stream?.getTracks().forEach((t) => t.stop());
}

export async function startCamera(
  video: HTMLVideoElement,
  facing: Facing,
  size: { width: number; height: number },
  previous?: MediaStream | null,
): Promise<CameraState> {
  if (typeof window !== 'undefined' && window.isSecureContext === false) {
    throw new CameraError('insecure', MESSAGES.insecure);
  }
  if (!navigator.mediaDevices?.getUserMedia) throw new CameraError('unsupported', MESSAGES.unsupported);
  stopStream(previous);
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: facing }, width: { ideal: size.width }, height: { ideal: size.height } },
    });
  } catch (e) {
    throw toCameraError(e);
  }
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  if (video.readyState < 1) {
    await new Promise<void>((res) => video.addEventListener('loadedmetadata', () => res(), { once: true }));
  }
  await video.play();
  // A câmera pode ignorar o pedido (notebook com uma só câmera): confia no que ela reporta.
  const reported = stream.getVideoTracks()[0]?.getSettings().facingMode;
  const actual: Facing = reported === 'environment' ? 'environment' : reported === 'user' ? 'user' : facing;
  return { stream, facing: actual, mirror: actual === 'user' };
}

export async function countCameras(): Promise<number> {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((d) => d.kind === 'videoinput').length;
  } catch {
    return 1;
  }
}
