import {
  createResolvedGalaxy, buildGalaxyField, isGalaxyField, type GalaxyDescription
} from '../engine/resolved-galaxy.js';

export function check(record: GalaxyDescription) {
  const options = {lean: true, count: 1700};
  const field = buildGalaxyField(record, options);
  const model = createResolvedGalaxy(options);
  model.resolve(record);
  if (isGalaxyField(record, field, options)) model.resolve(record, field);
  model.resolve({seed: 5, family: null, type: null, early: null, thickness: null});
  model.sample({x: 2, y: 1, z: 0}, 620, 1, 1200);
  // @ts-expect-error Seed is required.
  model.resolve({type: 4});
  // @ts-expect-error Reject an unsupported catalogue family.
  model.resolve({seed: 10, family: 'gas'});
  // @ts-expect-error Packed positions must contain signed shorts.
  model.resolve(record, {...field, position: new Float32Array()});
  model.dispose();
}
