export interface HapticEffect {
  startDelay: number;
  duration: number;
  strongMagnitude: number;
  weakMagnitude: number;
}
export interface HapticMotor {
  readonly effects?: readonly string[];
  readonly type?: string;
  playEffect(type: 'dual-rumble', params: HapticEffect): PromiseLike<unknown> | void;
  reset?(): PromiseLike<unknown> | void;
}
interface Events {
  addEventListener?(type: string, callback: () => void): void;
  removeEventListener?(type: string, callback: () => void): void;
}
export interface HapticsHost extends Events {
  readonly performance?: { now(): number };
  readonly document?: Events & { readonly hidden?: boolean };
  readonly navigator?: {
    readonly userActivation?: { readonly isActive: boolean };
    getGamepads?(): readonly ({ readonly connected?: boolean; readonly vibrationActuator?: HapticMotor | null } | null)[];
    vibrate?(ms: number): boolean;
  };
}
export type HapticSurface = string | { readonly name?: string | null } | null;
export interface HapticsOptions {
  host?: HapticsHost;
  gamepad?: number | false;
  vibrate?: boolean;
  gain?: number;
  /** Milliseconds between requests. Minimum 120, default 160. */
  cooldown?: number;
  surfaces?: Readonly<Record<string, { strong: number; weak: number; duration: number }>>;
}
export class Haptics {
  constructor(options?: HapticsOptions);
  readonly enabled: boolean;
  readonly paused: boolean;
  readonly disposed: boolean;
  readonly cooldown: number;
  /** Call inside a user gesture. Enabling never sends a pulse. */
  enable(event?: { readonly type: string; readonly isTrusted: boolean; readonly repeat?: boolean }): boolean;
  disable(): this;
  pulse(strong: number, weak: number, duration?: number): boolean;
  impact(speed: number, surface?: HapticSurface): boolean;
  footstep(surface?: HapticSurface, weight?: number): boolean;
  /** Flush at most one merged request. True means submitted. */
  frame(): boolean;
  stop(): this;
  pause(flag?: boolean): this;
  dispose(): void;
}
export {};
