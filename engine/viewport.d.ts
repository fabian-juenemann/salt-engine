export interface FitVerticalFovOptions {
  refAspect?: number;
  narrowWeight?: number;
  minFov?: number;
  maxFov?: number;
}
export function fitVerticalFov(baseFovDeg: number, aspect: number, options?: FitVerticalFovOptions): number;

export interface PixelBudgetOptions {
  lean?: boolean;
  profileMaxPixels?: number;
  desktopCeiling?: number;
  leanCeiling?: number;
  maxDpr?: number;
}
export interface PixelBudget {
  dpr: number;
  aspect: number;
  maxPixels: number;
  targetPixels: number;
  outWidth: number;
  outHeight: number;
  isPortrait: boolean;
  isNarrow: boolean;
  isUltrawide: boolean;
  isHighRes: boolean;
}
export function computePixelBudget(cssWidth: number, cssHeight: number, dpr?: number, options?: PixelBudgetOptions): PixelBudget;

export function watchDevicePixelRatio(win: Window | null | undefined, onChange: (dpr: number) => void): () => void;
