import { LineBasicMaterial, Vector2 } from 'three';
import { createSurfaceApproach, fadeNearCamera, type SurfaceApproach } from '../engine/surface-approach.js';

const way: SurfaceApproach = createSurfaceApproach({ from: 0.8, closest: 1.28 }).set(1.5, 7.5);
const setting = { value: new Vector2(0, 1) };
const line: LineBasicMaterial = fadeNearCamera(new LineBasicMaterial(), setting);
const out: Vector2 = way.fade(0.3, setting.value, { begin: 0.4 });
const numbers: number[] = [way.distance(0.2), way.zoomAt(3), way.pace(1), way.progress(1), way.closestZoom, way.from];
// @ts-expect-error The closest point follows from the body.
way.closestZoom = 1;
void [line, out, numbers, way.open];
