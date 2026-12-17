import {Traffic} from './traffic.js';
import type {TrafficOptions} from './traffic.js';
export interface ComfortOptions extends TrafficOptions {
  /** Desired coasting deceleration in m/s^2. Default 2.1. */
  coast?: number;
  /** Desired acceleration change in m/s^3. Safety limits take precedence. */
  jerk?: number;
  /** Ease to rest at known stops and stationary queues. Default false for replay compatibility. */
  smoothStops?: boolean;
}
export class ComfortTraffic extends Traffic {
  constructor(options?: ComfortOptions);
}
