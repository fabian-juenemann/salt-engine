import type { Stage } from './runtime.js';

export interface BrowserLinkOptions {
  /** Listen for input and change on these elements or their descendants. */
  controls?: Iterable<EventTarget>;
  /** Wake on free pointer motion and leave. Disable when only dragging or pointer lock matters. */
  hover?: boolean;
  /** After the game step, continue while keys are held or motion is settling. */
  whileActive?: () => boolean;
  /** Milliseconds from the first input event to the pre-render task, one sample per frame. */
  onLatency?: (ms: number) => void;
  /** Browser Event Timing for matching discrete inputs. At least 16 ms, rounded to 8 ms.
   * May be unavailable. Excludes pointer movement, wheel, and display scanout. */
  onPaint?: (ms: number, eventName: string) => void;
  /** Suspend on window blur. Defaults to true for top-level windows and false in iframes. */
  suspendOnBlur?: boolean;
}

// Accept the common surface of both branches of a portable stage.
type BrowserStage = Pick<Stage, 'canvas' | 'continuous' | 'remaining' | 'disposed' | 'running'
  | 'paused' | 'hidden' | 'outside' | 'lost' | 'holds' | 'hold' | 'stats'> & {
    request(): void;
    use(task: () => void): () => void;
  };

export class BrowserLink {
  constructor(stage: BrowserStage, options?: BrowserLinkOptions);
  /** Whether this link currently holds the stage. */
  readonly suspended: boolean;
  dispose(): void;
}

export {browserSettled} from './browser-settled.js';
