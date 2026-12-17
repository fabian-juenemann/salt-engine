export interface CaptureCanvasOptions {
  filename?: string;
  beforeDraw?: (() => void) | null;
  prefix?: string;
  subject?: string;
  credit?: string;
  withCaption?: boolean;
  download?: boolean;
}

export interface CaptureCanvasResult {
  width: number;
  height: number;
  filename: string;
  bytes: number;
  blob: Blob | null;
}

export function captureCanvasPng(
  canvas: HTMLCanvasElement,
  options?: CaptureCanvasOptions
): Promise<CaptureCanvasResult>;
