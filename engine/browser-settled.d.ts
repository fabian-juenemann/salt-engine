import type {WebGLRenderer} from 'three';

/** Wait for previously submitted work once, without blocking a draw.
 * Resolves false on timeout, hidden page or unsupported fences.
 * Rejects on cancellation or WebGL context loss. Timeout defaults to 4000 ms. */
export function browserSettled(renderer: WebGLRenderer, options?: {signal?: AbortSignal, timeout?: number}): Promise<boolean>;
