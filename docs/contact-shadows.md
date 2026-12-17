# Contact shadows for moving instances

Use `ContactShadows` for a tabletop, a planar floor, or a shelf carrying many moving boxes. It adds a near-ground occlusion term to Salt materials. Keep the existing sun shadow for directional cast shadows. For an unchanging set of spheres, `contactField` in `fixtures.js` already bakes a static field.

## Small scene

Run this from a module next to your other scene code with `stage` and `light` already set up. The imports below use the repository layout from `examples/`.

```js
import * as T from 'three';
import {ContactShadows} from '../engine/contact-shadows.js';

const geometry = stage.own(new T.BoxGeometry(.4, .45, .32));
const parcels = stage.own(new T.InstancedMesh(geometry, light.surface({color: 0xbc864c}), 8));
const contacts = stage.own(new ContactShadows({
  size: [192, 96], min: [-3, -1.5], max: [3, 1.5], height: 0
}));
const floor = new T.Mesh(
  stage.own(new T.PlaneGeometry(6, 3)),
  light.surface(contacts.surface({color: 0xc3b49b, roughness: .71}))
);
floor.rotation.x = -Math.PI / 2;
stage.scene.add(parcels, floor);

const pose = new T.Matrix4();
const place = time => {
  for (let i = 0; i < parcels.count; i++) {
    const y = .225 + .37 * (.5 + .5 * Math.sin(time * 2 + i));
    parcels.setMatrixAt(i, pose.makeTranslation(i * .65 - 2.275, y, 0));
  }
  parcels.instanceMatrix.needsUpdate = true;
  contacts.update(parcels);
};
place(0);
stage.use(s => place(s.time));
```

## Integration

- Apply `surface(options)` once when creating the receiving material. It preserves the supplied `paint` code and appends the occlusion calculation. Reserve `saltContactUV` and `saltContactMask` for the sheet.
- Use one field per `THREE.InstancedMesh`. After the simulation or replay has updated instance matrices, call `update(mesh)` before drawing. Set `instanceMatrix.needsUpdate = true` after edits as required by Three. No update is sent when the attribute version, instance count, visibility, geometry and world transform are unchanged.
- Choose `min` and `max` in world XZ coordinates. Leave some margin because the effect fades at the edges. `height` gives the world Y of the receiver. `reach` sets the maximum gap above the plane. `softness` spreads the footprint in world units. `strength` is in [0, 1].
- `size` accepts a square resolution or [width, height] in the range 4 to 2048 per side. The default 192 x 192 R8 sheet stores 36 KiB on the CPU and uses the same texel payload on the GPU. `bytes` gives the single sheet size. `imprints` reports the number of projected boxes in the last rebuild.
- The CPU projects a height-clipped approximation of each transformed local bounding box. Tall blocks affect the floor near their base. Holes, curved ground, cutouts, animation in vertex shaders, skinning, material visibility and custom instance hiding are outside the approximation. A zero-scale matrix removes a box from the sheet.
- Call `invalidate()` for manual changes outside the normal attribute version mechanism. It forces the next `update` to rebuild. A stage can own disposal, or call `dispose()` after removing the receivers.

The interactive example in `examples/lab-firebird.js` uses the same field for simulated tiles and recorded poses. Run `node --test spec/contact-shadows.test.mjs` to verify the CPU path, including exact restoration after rewind.
