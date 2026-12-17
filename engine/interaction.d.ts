import type { CanvasTexture, Material, Matrix4, Object3D, Texture } from 'three';

export type PanelSource = 'pointer' | 'keyboard' | 'script' | 'cancel';
type Rect = readonly [number, number, number, number];
type UV = Readonly<{ x: number; y: number }>;
type Target = Material | { value: Texture | null };
type Field<T> = {
  id: string;
  label?: string;
  rect?: Rect;
  value?: T;
  disabled?: boolean;
  onChange?: (value: T, source: PanelSource) => void;
};
export type PanelControl =
  | (Field<boolean> & { type?: 'toggle' | 'momentary' })
  | (Field<number> & { type: 'slider'; min?: number; max?: number; step?: number });
export interface PanelOptions {
  width?: number;
  height?: number;
  canvas?: HTMLCanvasElement | OffscreenCanvas;
  draw?: (ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, panel: Panel3D) => void;
  onChange?: (id: string, value: boolean | number, source: PanelSource) => void;
}
export class Panel3D {
  constructor(controls: readonly PanelControl[], options?: PanelOptions);
  readonly controls: readonly Readonly<{
    id: string; label: string; type: 'toggle' | 'momentary' | 'slider'; rect: Rect;
    value: boolean | number; min: number; max: number; step: number; disabled: boolean; pressed: boolean;
  }>[];
  readonly texture: CanvasTexture | null;
  readonly dirty: boolean;
  readonly disposed: boolean;
  readonly focused: string | null;
  value(id: string): number | boolean | undefined;
  set(id: string, value: number | boolean): boolean;
  hit(uv?: UV | null): string | null;
  focus(id: string): boolean;
  captured(pointerId?: number): string | null;
  pointer(type: 'down' | 'move' | 'up' | 'cancel', uv?: UV | null, pointerId?: number): boolean;
  key(code: string, down?: boolean): boolean;
  cancel(): boolean;
  invalidate(): this;
  render(): boolean;
  attach(material: Target, slot?: string): this;
  detach(material: Target, slot?: string): this;
  dispose(): void;
}

export type HandIntent = 'auto' | 'pickup' | 'drop' | 'use';
export interface HandContext {
  readonly kind: 'pickup' | 'drop' | 'use' | 'alternate';
  readonly object: Object3D;
  readonly hand: string | null;
  readonly socket: Object3D | null;
}
export interface HandAction extends HandContext {
  readonly state: 'pending' | 'running' | 'committed' | 'cancelled';
  commit(): boolean;
  cancel(): boolean;
}
export interface HandsOptions {
  world?: Object3D | null;
  onBegin?: (action: HandAction) => void;
  onEnd?: (action: HandAction) => void;
}
export interface HandItem {
  hand?: string;
  carry?: boolean;
  grip?: Matrix4;
  use?: (action: HandAction) => void;
  alternate?: (action: HandAction) => void;
}
export class Hands {
  constructor(sockets: Readonly<Record<string, Object3D>>, options?: HandsOptions);
  readonly disposed: boolean;
  add(object: Object3D, options?: HandItem): this;
  remove(object: Object3D): boolean;
  held(hand: string): Object3D | null;
  busy(hand: string): boolean;
  context(target: Object3D | null | undefined, intent?: HandIntent): HandContext | null;
  /** Reserves the target and hand until commit or cancel. */
  begin(target: Object3D | null | undefined, intent?: HandIntent): HandAction | null;
  trigger(target: Object3D | null | undefined, intent?: HandIntent): HandAction | null;
  drop(hand: string): HandAction | null;
  cancel(): void;
  dispose(): void;
}
export {};
