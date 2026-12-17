# Reactive Character & World State Machine (`saltkit-webgl/reactor`)

`Reactor` sits right beside `Director` and `GrabRig` so characters, creatures, or machinery can react to the visitor on their **own comic timing** (`think` pause → `duration` action → `onLand` impact/dust/foley) while staying 100% safe when a visitor rushes ahead (`ifRushed: 'skip-to-latest' | 'finish-fast' | 'queue'`) or when `capture.mjs --scrub` / `Restart` jumps directly to any state!

## Quick Start

```js
import { Reactor } from 'saltkit-webgl/reactor'

const reactor = stage.own(new Reactor({
  ifRushed: 'skip-to-latest', // prevents a rushing visitor from breaking mid-flight animations!
  onIdle: {
    after: 6,
    fire: () => glanceAtVisitor(),
    reset: () => lookBackAtStage()
  }
}))

reactor
  .when('step-1', {
    trigger: ctx => ctx.progress >= 0.30,
    think: 0.4,       // comic pause before moving
    duration: 0.85,
    onThink: u => { creature.headTilt = u * 0.18 },
    onUpdate: u => { creature.step(0, 1, u) },
    onLand: () => { shake.impact(0.4); foley.hit('concrete', 0.85); dust.burst(24) },
    onSnap: () => { creature.snapTo(1) },
    onReset: () => { creature.snapTo(0) }
  })
  .when('step-2', {
    trigger: ctx => ctx.progress >= 0.65,
    think: 0.25,
    duration: 0.75,
    onUpdate: u => { creature.step(1, 2, u) },
    onLand: () => { shake.impact(0.5); foley.hit('piston', 0.9) },
    onSnap: () => { creature.snapTo(2) },
    onReset: () => { creature.snapTo(1) }
  })

// Inside stage.start(dt):
reactor.update(dt, { progress: handle.progress })

// Inside window.__saltScrub & Restart (deterministic, scrub-safe!):
window.__saltScrub = p => {
  handle.setProgress(p, true)
  film.scrub(p * duration)
  reactor.syncTo({ progress: p })
}
```
