# drive-interior

## Light a moving cabin from windows and displays

Parent the cockpit to the vehicle at the road datum, facing positive Z. Pass a shared Lighting instance and update the gauges and tunnel state each frame. Mirror and display textures stay caller owned.

```js
import {buildCockpit} from 'saltkit-webgl/drive-interior'
const cabin = buildCockpit({scene:vehicle,lighting:light,lean:false})
cabin.root.visible = true
cabin.update({time:4,dt:1/60,speed:14,steer:.1,rain:.45,tunnel:.1})
```

The cockpit starts hidden. Its root matrix is controlled by the owner. Parent it to a vehicle or update its matrix and matrixWorldNeedsUpdate explicitly. Pass seconds and metres per second. Use setLabels and setDisplay for optional textures and call dispose when the vehicle unloads.

## Cost and checks

The area light and window are analytic approximations. The dashboard needs no separate lamp pass. Any live mirror still needs a reflection source.

Rotate the car and enter a tunnel. Look for directional lighting on the door, stable numerals, matching steering and the same draw count with the analytic term active.
