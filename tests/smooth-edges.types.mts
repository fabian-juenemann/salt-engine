import { FloatType, Object3D, Scene, Sphere, UnsignedByteType, Vector3 } from 'three';
import { SmoothEdges, sphereBounds } from '../engine/smooth-edges.js';

const smooth = new SmoothEdges(new Object3D(), { bounds: new Sphere(new Vector3(), 1), order: 2 });
const end: () => void = smooth.attach(new Scene());
const given: void = smooth.release();
const part: [number, number, number, number] | null = sphereBounds({ x: 0, y: 0, z: -3 }, 1, new Float32Array(16));
// @ts-expect-error A sphere around the objects is needed.
new SmoothEdges(new Object3D(), {});
new SmoothEdges(new Object3D(), { bounds: new Sphere(), type: UnsignedByteType });
// @ts-expect-error A target with several samples per pixel cannot hold full floats everywhere.
new SmoothEdges(new Object3D(), { bounds: new Sphere(), type: FloatType });
void [end, given, part, smooth.picture.visible];
