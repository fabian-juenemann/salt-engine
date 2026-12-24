import { loadStarField, StarField, starWhite, type BrightStar, type StarReader } from 'saltkit-webgl/star-field';
import { readStarHead, StarChoice, type StarHead } from 'saltkit-webgl/star-cells';
import { PerspectiveCamera, Vector3, type WebGLRenderer } from 'three';

declare const renderer: WebGLRenderer;
const field: StarField = await loadStarField('data/stars', { stars: 300000, integrity: 'sha384-x', onError: (error, cell) => { void error; const n: number = cell; void n; } });
const camera = new PerspectiveCamera();
field.update(camera, { width: 1920, height: 1080, eye: [1, 2, 3], white: starWhite(-3, 5e-4) });
field.update(camera, { width: 1920, height: 1080, eye: new Vector3() });
const drawn: boolean = field.prepare(renderer), more: boolean = field.refining;
const lights: BrightStar[] = field.brightest([0, 0, 0], 4);
const head: StarHead = await readStarHead(new ArrayBuffer(9)), read: StarReader = async (start, length) => new ArrayBuffer(length - start);
new StarField(head, read, { fade: 0, exact: 3 });
new StarChoice(head, { ahead: 1 });
// @ts-expect-error The size of the image is needed.
field.update(camera, {});
// @ts-expect-error A field needs a function that reads its cells.
new StarField(head);
// @ts-expect-error The report of the state is read only.
field.refining = false;
void drawn; void more; void lights;
