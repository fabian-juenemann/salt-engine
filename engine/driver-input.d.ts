/** Whether this canvas's window reports touch points or a coarse pointing device. */
export function touchAvailable(canvas: HTMLCanvasElement): boolean;

/** A single simulation step. Local +X is left and local +Z is forward. */
export interface DriverControls {
  /** Pedal fractions from zero to one. */
  throttle: number;
  brake: number;
  handbrake: number;
  /** Normalized steering. Positive values turn left. */
  steer: number;
  /** Selected direction. The throttle still supplies power in reverse. */
  reverse: boolean;
}

export interface DriverInputOptions {
  /** Mount a self-contained two-thumb control strip in this positioned element. */
  touch?: HTMLElement | false;
  /** Standard mapping only. Defaults to the first available pad. */
  gamepad?: number | false;
  /** Dead zone of the left stick's horizontal axis. Default 0.14, range [0, 1). */
  deadzone?: number;
  /** Wake an event-driven view on user actions or gamepad connection changes. */
  onChange?: (input: DriverInput) => void;
  /** Translated control names. Pedal names also appear on screen. */
  labels?: Partial<Record<keyof DriverControls, string>>;
}

export class DriverInput {
  constructor(canvas: HTMLCanvasElement, options?: DriverInputOptions);
  readonly canvas: HTMLCanvasElement;
  /** Assigning here uses the same reset and touch cleanup as pause(). */
  paused: boolean;
  readonly disposed: boolean;
  /** Held controls, an unsampled key tap or a gear change. Gamepad values update in sample(). */
  readonly active: boolean;
  /** Poll at most once, consume short taps, refresh touch indicators and return the supplied object. */
  sample<T extends object = DriverControls>(out?: T): T & DriverControls;
  /** Pause or resume. Pausing also resets the controls. */
  pause(value?: boolean): this;
  /** Release every hold and select forward. */
  reset(): this;
  dispose(): void;
}
