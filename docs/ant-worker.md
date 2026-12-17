# ant-worker

## Build the macro subject off the main thread

Bundle a dedicated module worker entry and install its one-shot port. Use the ant module on the host. Keep a direct path if workers are unavailable.

```js
import {installAntWorker} from 'saltkit-webgl/ant-worker'
installAntWorker(self)
```

## Cost and checks

Only use this entry inside the worker. Starting a worker and rebuilding buffers on the GPU still takes time.

Confirm that the port closes after the first response and compare first-use frame intervals.
