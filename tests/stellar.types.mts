import { getSharedStarResources } from 'saltkit-webgl/stellar';
import type { BufferGeometry, Data3DTexture, PlaneGeometry, SphereGeometry } from 'three';

const field = getSharedStarResources(true);
const quality: 'lean' | 'full' = field.key;
const refs: number = field.refs;
const grid: Data3DTexture = field.field;
const freq: number = field.fieldFreq;
const shell: SphereGeometry = field.coronaSphere;
const sphere: BufferGeometry = field.unitSphere;
const quad: PlaneGeometry = field.glintQuad;
const loops: BufferGeometry[] = [field.loops.solar, field.loops.active, field.loops.giant];
// @ts-expect-error The former declaration described a field which never existed.
field.sphere;
// @ts-expect-error Reference counting is managed by the engine.
field.refs++;
field.release();
