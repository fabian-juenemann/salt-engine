# Thin runoff on existing ground

Show pooling water and moving glints on an existing terrain material with one packed texture and no additional mesh.

## Usage

RunoffFilm borrows a RunoffField and optionally a TrailField. Its surface(options) composes Lighting shader hooks once. Call activate() to begin accepting weather or pour(x,z,volume) to add cubic metres and activate. Call update(seconds,{rain,cover}) after trail updates. Both weather values range from zero to one. Snow cover masks the film. Zero seconds allows paused track edits while retaining water volume.

The film owns simulation timing for that field. It integrates rainfall before stepping at interval seconds, default .061. Defaults in metres per second are rainRate .0000139, dryRate .0000024 and infiltration .0000008. Evaporation scales with the dry fraction. Dry fields can skip simulation. The [underlying solver](runoff.md) builds on the [Concord flooding model](https://github.com/concord-consortium/flooding-model).

```js
import {Lighting} from 'saltkit-webgl/lighting'
import {RunoffField} from 'saltkit-webgl/runoff'
import {RunoffFilm} from 'saltkit-webgl/runoff-film'
const lighting = new Lighting()
const basin = new RunoffField({width:40,height:30,cellSize:.05})
const film = new RunoffFilm(basin,{interval:.08})
const paving = lighting.surface(film.surface({color:0x877668,roughness:.71}))
film.pour(1,.75,.00004)
film.update(.08,{rain:.6})
console.log(film.report().balance.error)
paving.dispose()
film.dispose()
lighting.dispose()
```

## Costs and checks

The RGBA8 map stores square-root depth, signed flow and water level at 1 mm steps from level minus 128 mm through level plus 127 mm. Set level near the local ground elevation, default 0. maxDepth defaults to .002 m and flowScale to .0000094 m per substep. Quantization affects presentation only. The texture requires four bytes per cell on each side and maxTexture defaults to 2048. Trails add a rest-height copy of eight CPU bytes per cell plus their cached samples. Use RunoffLayer for a displaced water mesh.

pourRunoff(field,x,z,volume,radius = 1,profile = 'soft') distributes an independent source over cells and preserves volume at the border. Use 'disk' for uniform coverage. Radius is an integer from 0 to 128. report() scans the balance, so sample occasionally. It includes held volume, peak depth, flowing volume per second, changed cells, CPU bytes and upload requests for changed packed data. Dispose the film separately from material and trails.

Run `node --test spec/runoff-film.test.mjs` for the CPU checks.
