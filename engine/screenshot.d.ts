export interface CaptureCanvasOptions {
  filename?: string;
  beforeDraw?: (() => void) | null;
  prefix?: string;
  subject?: string;
  /**
   * Shown at the right end of the last title line, or on its own lines if it
   * does not fit there. It is never left out or cut off.
   */
  credit?: string;
  /**
   * Write `prefix`, `subject` and `credit` into the picture. A canvas smaller
   * than 320 x 180 pixels, or 180 x 320 upright, is enlarged to that size with
   * its aspect ratio kept, and the result reports the size of the file. The
   * text of an upright or square picture follows its width, because a phone
   * shows it that wide. The text breaks between words, and inside a word only if
   * it is wider than a line, but never beside a no-break space that fits in a
   * line with its neighbours. Browsers without `Intl.Segmenter` split such a
   * word only in front of Chinese and Japanese characters. If a part is still
   * too wide, the whole caption gets smaller type, down to six tenths. The
   * promise is rejected with a `RangeError` if a side of the canvas is 0, if
   * the enlarged picture would be longer than 8192 pixels, if such a part still
   * does not fit, or if the lines are together higher than the picture. Texts
   * without a visible character count as empty. Without a caption the picture
   * always keeps its size.
   */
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
