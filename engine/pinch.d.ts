export interface PinchTrackerOptions {
  onPinch?: (ratio: number, event: PointerEvent) => void;
  onDrag?: (dx: number, dy: number, event: PointerEvent) => void;
  onDragStart?: (event: PointerEvent) => void;
  onDragEnd?: (event: PointerEvent) => void;
  onTap?: (event: PointerEvent) => void;
  minDist?: number;
  tapThreshold?: number;
  minRatio?: number;
  maxRatio?: number;
}

export interface PinchTracker {
  readonly activeCount: number;
  dispose(): void;
}

export function attachPinchTracker(
  element: HTMLElement,
  options?: PinchTrackerOptions
): PinchTracker;
