# snow-bed

## Move the snow, then query its new surface

Use one bed for physics and rendering. Stamp a local brush with a horizontal direction. Compact controls the fraction lost to settlement. Let the renderer consume and clear the dirty area.

```js
import {SnowBed} from 'saltkit-webgl/snow-bed'
const bed = new SnowBed({size:16,cells:128,depth:.24,ice:.08})
const before = bed.volume()
bed.stamp(0,0,{radius:.31,depth:.09,dx:.45,compact:0})
console.log(bed.height(0,0),bed.volume()-before,bed.dirty())
```

Use `weather(dt, {snowfall, melt, freeze})` at a coarser cadence than the renderer. Rates are metres per second. Snow melts first, then ice. World units are metres with the grid centered on x and z. When editing raw arrays call `mark(x0,z0,x1,z1)` with inclusive integer grid bounds.

## Cost and checks

A height grid represents one upper surface per horizontal location. It has no caves or overhangs. Each point stores four Float32 values and the mesh requires separate buffers.

Compare total cubic metres before and after a conservative stroke including along a boundary. Check the center falls, a side ridge grows and the base remains unchanged.
