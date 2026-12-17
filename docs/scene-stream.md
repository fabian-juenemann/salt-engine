# Streaming across a cut

Share a single bank as described in [image policy](image-policy.md). A SceneStream keeps the visible scene and at most one incoming build. Acquire resources with the factory's `own` function. A repeated `prepare(id)` joins the same request. `activate(id)` transfers ownership synchronously. An old generation's leases are released on retirement. Include `stream.incoming?.memory.geometry` in the ledger if your factory reports geometry bytes.

Use `stream.leadMS(minimum,maximum)` with bounds in milliseconds. It observes successful preparation times including decode, compile and submission. A slow section increases the estimate immediately. Subsequent fast sections reduce it gradually. This is a conservative planning hint. It cannot predict an unusually heavy first use. Supply a higher floor for known transitions such as starting shadows, or a shorter cap when conserving data.

```js
const untilCutMS = 1000 * (nextTime - playhead) / speed
const required = stream.leadMS(firstShadow ? 3450 : 1300, 10000)
if (playing && visible && stream.pending !== nextId &&
    (untilCutMS <= required || (budget.limits.preloads && untilCutMS < 10000))) {
  stream.prepare(nextId).catch(handleCancelledOrFailedLoad)
}
```

Run this only while a next chapter exists, speed is positive and the load can fit. Distinguish required work from speculation. Cancel unwanted loads during seeks. The caller must handle a missed deadline explicitly, including pausing audio. Never report that pause as a rendered frame. In the example, use `node tools/check-cadence.mjs release` for a cold uninterrupted traversal. Use `node tools/check-flight.mjs --live --loss` for forced seeks, input, audio, loss and restoration.
