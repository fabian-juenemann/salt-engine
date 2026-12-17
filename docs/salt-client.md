# Run Salt tools through MCP

Use `tools/salt-client.mjs` from the repository root for a reproducible agent session. It spawns `node engine/ai.mjs mcp` with dedicated pipes and the [2025-11-25 MCP handshake](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle). The client has no package dependencies, configuration files or write-enable options. The server needs its generated `dist/ai-reference.json` to match the tips in `docs/`.

## Try it in PowerShell

```powershell
'{"name":"salt_guide","arguments":{"id":"device-first-use"}}' | node tools/salt-client.mjs --catalog dist/lab-next
'[{"name":"salt_assets","arguments":{"kind":"sound","query":"rain","limit":2}},{"name":"salt_diagnose","arguments":{"metrics":{"intervals":[16,16,42]}}}]' | node tools/salt-client.mjs --catalog dist/lab-next
```

Pass `--root PATH` only for an isolated scene workspace. Set `--project PATH` only when explicitly choosing a project on a server that supports it. The CLI forwards those options unchanged. Keep host paths out of tool arguments. A single input object produces one structured result. A list runs in order in the same process and produces a JSON array. A failed batch emits a diagnostic with the failing tool and zero-based index on stderr and exits with status 1. No partial result is printed.

## Use it in an agent or build

```js
import {connectSalt} from './tools/salt-client.mjs'

const salt = await connectSalt({
  catalog: 'dist/lab-next',
  timeout: 30000,
  onEvent(e) {
    if (e.type === 'response') console.error(e.name ?? e.method, e.ms, e.code ?? 'ok')
  }
})
try {
  const available = await salt.tools()
  const resources = await salt.resources()
  const start = resources.find(r => r.uri === 'salt://guide/start')
  const intro = JSON.parse((await salt.read(start.uri)).contents[0].text)
  const tip = await salt.call('salt_guide', {id: 'device-first-use'})
  const shelf = await salt.call('salt_assets', {query: 'rain', kind: 'sound', limit: 2})
  console.log({tools: available.map(t => t.name), modules: intro.modules, tip, shelf})
} finally {
  await salt.close()
}
```

Inspect each tool's `inputSchema` before sending scene data. Use `await salt.raw(name, args)` to retain the complete [tool result](https://modelcontextprotocol.io/specification/2025-11-25/server/tools), including `isError`, text and optional base64 image or audio blocks in `content`. Use `call` for `structuredContent` alone. On a tool failure, inspect `error.code` and `error.detail` for suggested corrections. Protocol errors retain their numeric JSON-RPC code. `read(uri)` returns the complete [resource result](https://modelcontextprotocol.io/specification/2025-11-25/server/resources) with a `contents` array.

For each demo, record tool names, response times and errors via `onEvent`. Match `request` and `response` by `id`. The `bytes` field counts each complete UTF-8 message including its newline. Local errors have no reply bytes. A response reports `ms`, `ok` and any error `code`. Capture the selected asset keys and actual preview separately. Pass observed frame intervals to `salt_diagnose` when available. The example intervals above only demonstrate the input format.

## Limits and shutdown

- Requests accept `{signal, timeout}` as a final argument. The same options on `connectSalt` set a session abort signal and a default per-request timeout of 90000 ms. The CLI accepts `--timeout MS`.
- [Cancellation](https://modelcontextprotocol.io/specification/2025-11-25/basic/utilities/cancellation) rejects local requests promptly. A late reply is ignored. Aborting initialization closes the connection. Always await `close()` in `finally`. It closes stdin first and escalates after 1.25 and 2.5 seconds if the server fails to exit.
- Up to eight requests may be pending. Each request and the entire CLI input are limited to 2 MiB. The response and CLI output limits are 12 MiB. A CLI batch accepts 1 to 64 calls.
- Run `node --test spec/salt-client.test.mjs` for real subprocess checks. These use the library tools without selecting a scene root or project.
