import type { Material, Mesh } from 'three';

export class Text extends Mesh {
  text: string;
  font: string | null;
  fontSize: number;
  color: number | string;
  maxWidth: number;
  anchorX: number | 'left' | 'center' | 'right';
  anchorY: number | 'top' | 'top-baseline' | 'middle' | 'bottom-baseline' | 'bottom';
  textAlign: 'left' | 'right' | 'center' | 'justify';
  letterSpacing: number;
  lineHeight: number | 'normal';
  outlineWidth: number | string;
  outlineColor: number | string;
  sync(callback?: () => void): void;
  dispose(): void;
}

export const SALT_FONTS: Readonly<{
  sans: string;
  serif: string;
  mono: string;
}>;

export function make3DText(
  text: string,
  options?: {
    font?: 'sans' | 'serif' | 'mono' | string;
    fontSize?: number;
    color?: number | string;
    maxWidth?: number;
    anchorX?: number | 'left' | 'center' | 'right';
    anchorY?: number | 'top' | 'top-baseline' | 'middle' | 'bottom-baseline' | 'bottom';
    textAlign?: 'left' | 'right' | 'center' | 'justify';
    letterSpacing?: number;
    lineHeight?: number;
    outlineWidth?: number;
    outlineColor?: number | string;
    material?: Material | null;
  }
): Text;
