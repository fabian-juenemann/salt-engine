# Population

Import `Population` from `saltkit-webgl/population` or the local
`../engine/population.js` entry. It has no graphics or physics dependencies.

## Recipe for a generated town

Give each person a stable ID and a repeating list of arrival times. Use XZ
metres, radians and absolute simulation seconds. Feed the camera's horizontal
position and direction to one population per town.

```js
import { Population } from 'saltkit-webgl/population'

const town = new Population({ seed: 42, near: 20, far: 100, maxActive: 96 })
const hour = 3600
for (let i = 0; i < 2; i++) {
  town.add({
    id: 'guest' + i, group: 'table', phase: i * 6, speed: 1.3,
    schedule: [
      { at: 0, x: -40, z: i, activity: 'sleep', social: false, via: [[-14, i]] },
      { at: 8 * hour, x: i, z: -6, activity: 'breakfast' },
      { at: 9 * hour, x: 30, z: -20 + i, activity: 'work', social: false },
      { at: 18 * hour, x: -40, z: i, activity: 'home' }
    ]
  })
}
town.prepare()
const view = { x: 0, z: 0, dx: 0, dz: -1 }
const people = town.update(8.5 * hour, view)
for (const p of people) {
  console.log(p.id, p.x, p.z, p.lod, p.activity, p.partner)
}
```

- A day has 86,400 seconds. `day` starts at zero, `second` is the current
  time of day. `night` is true before 06:00 and from 18:00. `daylight` smoothly
  changes between 0 and 1 over the hour around sunrise and sunset.
- A person waits at a stop until departure, then walks to the next stop
  along the outgoing `via` points. The last route returns to the first stop.
  Positive `phase` delays all arrivals in seconds. Preferred speed defaults
  to 1.35 m/s. If travel time exceeds the available gap, movement starts
  immediately and speeds up to reach the next stop on time.
- Intermediate corners use short quadratic arcs approximated by four segments.
  Set `turnRadius: 0` for exact waypoint crossings. Supply routes that clear
  obstacles. The module does not compute paths, collisions or ground height.
- `town.sample(id, seconds, out)` resolves the base state directly, including
  events, with no camera or social pairing. Hidden people yield `null`.
  Omit time for the current instant and omit `out` for a fresh object.
  The repeatable unsigned `seed` on each person depends on world seed, ID
  and ID type. It is safe to generate appearance independently of visit order.

## Rendering and activity

Use `town.update(simulationSeconds, view)` after a camera cut, teleport, rewind
or normal tick. The result and the state objects in `town.active` are reused.
Copy any data you want to retain. Recycle actor instances by ID when someone
leaves this list. Orient a +Z model with `root.rotation.y = p.yaw`. Use the
separate `gaze` angle for head direction and `walking` for locomotion.

| Selection | Work |
| --- | --- |
| Inside `near` (18 m by default) | Full circle, including nearby people behind the camera. Use `inView` for rendering. Eligible group members can converse. |
| Between `near` and `far` (72 m by default) | Only inside the horizontal `fov` (108 degrees by default). These `mid` records carry schedule and reactions. Use cheaper meshes or instancing. |
| Outside interest | No AI tick. Positions resolve from the absolute clock when the route enters the queried region. |

The default budget keeps the nearest 160 eligible people. Override
`view.maxActive` per frame, or use `Infinity` to return all eligible people.
The budget limits detailed state updates and output. Nearby cell candidates
still need range and view tests. The spatial index stores time intervals for
each cell a route crosses. Memory and insertion time grow with the number of
crossings. `cellSize` defaults to 24 m. Optional `prepare()` builds the
interval trees ahead of the first frame. Each visited cell reuses its
occupants until the next arrival, departure or rewind.

Nearby stationary people with the same `group` can pair within `talkRadius`
(2.4 m by default). Each checks up to 12 pending group members. Speakers
alternate every four seconds. The `activity` values become `talk` and
`listen`, with reciprocal `partner` IDs. The `scheduled` field retains the
original activity. Set `social: false` on a stop to opt out.

## Reactions and saves

```js
const affected = town.react({ x: 0, z: -5, radius: 3, duration: 5, activity: 'greet' })
town.change('guest1', { activity: 'read' })
const snapshot = JSON.parse(JSON.stringify(town.save()))
town.restore(snapshot)
town.update(town.time, view)
```

`react` selects people by exact distance at the current simulation time,
even outside the camera and its budget. An optional `group` filters recipients.
The latest reaction overrides activity and gaze for its duration while the
walk continues. `change(id, {hidden: true})` removes a person from selection.
Set `hidden: false` or `activity: null` to clear the respective change.
Call `update` after edits to refresh the active list.

Saves contain a version, world seed, absolute time and changed IDs only.
For a fresh process, recreate the same schedules and seed before restoring.
Expired reactions are omitted. Saves preserve current changes without
recording every prior interaction. Restore validates all changes before
applying them.

## Measurement

`town.stats` reports cells queried, people examined, eligible candidates,
near and mid counts, dropped candidates and social pairs. Run
`node --test spec/population.test.mjs` for schedule, serialization and
index checks. `node tools/people.mjs` measures 2,000, 5,000 and 10,000
residents on matched continuous and jump paths, with unlimited output
and a 96-person cap. [Local results](../checks/people.json) record synchronous
elapsed milliseconds, process CPU totals, sample counts and crowd density.
These measurements exclude rendering and pathfinding.
