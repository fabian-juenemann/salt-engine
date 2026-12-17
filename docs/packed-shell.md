# Packed shell

Two opt-in builders assemble indexed geometry with packed surface channels for detailed models, moving joints or a replay silhouette.

## Loft a painted object

```js
import {PackedShell,shellFinish} from 'saltkit-webgl/packed-shell'
const mold = new PackedShell()
const enamel = shellFinish('#ee8539', 2, .95)
mold.loft(enamel, [[0,0,0,.4,.42],[.5,0,.03,.48,.54],[.9,0,0,.38,.43]])
mold.rod(enamel, [0,.5,0], [0,1.1,0], .025, .04, 8, true)
const geometry = mold.build('Lamp shade')
```

`PackedShell` writes 12 bytes of position, 6 of normalized signed 16-bit normals, 4 of [half-float UVs](https://threejs.org/docs/pages/BufferAttribute.html) and 4 raw bytes of finish per vertex. `shellFinish(rgb,type=0,ao=1)` accepts a 24-bit RGB number or six-digit hex string. Four bits each store finish type and ambient visibility. Add `shellGLSL` to your vertex header. It declares `finish` and provides `saltFinishID()`, `saltShellAO()` and linear `saltShellColor()`. Use these to drive one material table. The geometry has no automatic lighting program. For a solid or ghost silhouette, `new PackedShell({surface:false})` stores only position and normal at 18 bytes per vertex and skips UV packing and paint callbacks. Do not bind a shader requiring finish or UV in this mode.

A shell may combine the following methods before `build(name)`. All accept the finish first. Positions, lengths and radii share the object's local unit. Set `side=-1` to mirror subsequent X coordinates and restore `side=1` afterwards. Use a two-sided material for mirrored or double-wall geometry. Release the builder after assembly. Dispose the returned geometry when removed.

- `grid(paint,xs,ys,point,wrap=false,uScale=1,vScale=1)` samples a rectangular grid. Paint may be a function. Both callbacks receive u, v, column and row. Return XYZ with optional U, V and ambient visibility. Wrap smooths the seam between the first and last column. A patch allows up to 1048576 vertices. Prefer much smaller grids.
- `panel(paint,a,b,c,d?,us=1,vs=1)` appends a triangle or quad. `plate(paint,path,map,depth=0,side=paint)` triangulates a simple planar outline and optionally adds side walls. Map its XY coordinates and depth to model points.
- `loft(paint,stations,sides=20,steps=2,start=0,end=2π,pad=0)` uses stations `[z,x,y,halfWidth,halfHeight,exponent?]`. Angle zero is the top edge. Only the optional exponent can be omitted on individual stations. Its default .8 participates in interpolation. `shellProfile(stations,t)` interpolates each channel monotonically between consecutive stations. `shellOval(station,angle,pad)` samples the cross section, with a default exponent .8. `shellPower` raises the absolute value and restores its sign.
- `box(paint,center,size)` uses full lengths. `sphere(paint,center,radii,around,along)` uses radii. `lathe(paint,center,axis,rows,sides)` rotates offset, radius and optional visibility around axis 0, 1 or 2 for X, Y or Z. `rod(paint,a,b,startRadius,endRadius,sides,cap)` and `tube(paint,path,radius,sides,steps)` create straight and curved links. Tube radius can vary with distance fraction.

## Compact joint-enabled surfaces

```js
import {coachSkin,coachFinish} from 'saltkit-webgl/packed-shell'
const casing = coachSkin()
const metal = coachFinish(0x546672,.3,.7)
casing.patch(metal,8,2,(u,v)=>[u,v,.05*u*u])
casing.pivot()
casing.ellipsoid(metal,[.5,.4,.15],[.2,.2,.04])
const meshData = casing.geometry()
```

`coachSkin({rotor=1,carrier=4,padding=.13})` stores float positions, a signed octahedral normal, normalized RGBA8 `color` and raw RGBA8 `coach` for a total of 24 bytes per vertex. Add `coachGLSL` to the vertex header, decode with `saltCoachNormal(normal.xy)`, square `color.rgb` to recover linear tint and use `vec2(color.a,coach.w/255.)` for UV. The first two coach bytes are roughness and metalness. The low nibble of coach.z is a material kind. The upper nibble is a joint ID.

`coachFinish(color,roughness,metalness=0,kind=0)` takes a Three color representation, unit roughness and metalness, and a material kind from 0 to 15. `patch` takes divisions, a point callback returning XYZ with optional ambient visibility, and an optional winding reversal or facing vector. `ellipsoid` takes centre, radii, optional longitude and latitude divisions, then lower and upper latitude. `pivot()` tags subsequent geometry for a rotor. `pivot(true)` tags a fixed carrier and `body()` restores joint zero. Deform in the vertex shader and keep culling padding large enough. A standard material without the normal decode will shade this layout incorrectly.

Both byte budgets exclude indices, construction scratch, textures and instance data. Use `node --test spec/packed-shell.test.mjs spec/quay-cars.test.mjs spec/formula-car.test.mjs` to check seam continuity, angular error, packed IDs and silhouette payload.
