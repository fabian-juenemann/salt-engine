# Give an LLM local scene tools

Use `serveMcp` to expose selected JavaScript functions to an MCP client. The adapter runs in Node, outside the browser renderer. It uses Node built-ins only. A host launches the process and connects its standard streams. No port, database or credentials are required.

## Try a tool

Save this as `scene-tools.mjs` in a project with the Salt package installed.

```js
import {serveMcp} from 'saltkit-webgl/mcp-stdio'

await serveMcp({
  name: 'scene-notes',
  version: '1.0.0',
  instructions: 'Inspect the scene before proposing edits.',
  tools: [{
    name: 'scene_scale',
    description: 'Convert a prop length from millimetres to metres.',
    annotations: {readOnlyHint: true, openWorldHint: false},
    inputSchema: {
      type: 'object',
      properties: {mm: {type: 'number', minimum: 0}},
      required: ['mm'],
      additionalProperties: false
    },
    run({mm}, {signal}) {
      signal.throwIfAborted()
      return {structuredContent: {metres: Number(mm) * 0.001}}
    }
  }],
  resources: [{
    name: 'Scale guide',
    uri: 'salt://guide/scale',
    mimeType: 'text/plain',
    read: () => 'Use metres for the room. One millimetre equals 0.001 metres.'
  }]
})
```

In a client with local MCP support, set the command to `node` and the arguments to `["/absolute/path/to/scene-tools.mjs"]`. On Windows use an absolute path such as `C:/work/project/scene-tools.mjs`. Set the working directory explicitly in the client if a tool needs it. Ask the model to call `scene_scale` with `{"mm":125}`. It receives `{"metres":0.125}` in JSON and text. The guide appears under `resources/list`.

The adapter sends protocol messages on stdout. Send diagnostics to stderr. Keep Node modules out of the browser entry point.

## Let the model see and hear its work

Give each operation a short description and a small input schema. Use the same handler for the CLI and the MCP adapter. Make each request self-contained. Pass a project identifier, camera name, revision and time explicitly when needed. For scene edits, check the revision again just before saving. Keep previews in memory when possible.

An application can return measurements, a rendered image and a short audio preview in the same tool result. This example expects encoded PNG and WAV bytes from the application.

```js
function preview({camera, time, png, wav, peak}) {
  return {
    structuredContent: {camera, time, peak},
    content: [
      {type: 'text', text: camera + ' at ' + time + ' s, peak ' + peak},
      {type: 'image', mimeType: 'image/png', data: Buffer.from(png).toString('base64')},
      {type: 'audio', mimeType: 'audio/wav', data: Buffer.from(wav).toString('base64')}
    ]
  }
}
```

The client decides which media it can display or send to a model. Keep a useful summary in the text block. Use a JSON object for `structuredContent` to work across both protocol generations. With no text block, the adapter adds serialized JSON. Legacy clients receive scalar and array results as serialized text. Return plain JSON data. Convert dates and other objects with `toJSON()` to plain values before returning them. A declared `outputSchema` validates the structured object as it will reach the client. A field set to `undefined` disappears from JSON and cannot satisfy `required`. See [MCP tool results](https://modelcontextprotocol.io/specification/2026-07-28/server/tools).

## Registration and errors

- Register `tools` as an ordered array of `{name, description, inputSchema, run}`. Optional fields include `title`, `annotations` and `outputSchema`. Use 1 to 128 ASCII letters, digits, dots, underscores or hyphens for names. Each `run(args, {signal})` may be synchronous or asynchronous.
- Register optional `resources` as `{uri, name, mimeType?, description?, title?, read}`. Each `read({signal})` returns text or a `Uint8Array`. Only exact registered URIs are routed. A resource URI never triggers file access or a network request on its own.
- Use object schemas for inputs and outputs. The local JSON Schema 2020-12 subset supports primitive types, objects, arrays, `properties`, `required`, `additionalProperties`, `items`, string, item and property count bounds, numeric bounds, scalar `const` and scalar `enum` values. Descriptions, examples and defaults are [annotations](https://json-schema.org/understanding-json-schema/reference/annotations). Provide any fallback values in the handler. Keep bounds consistent and specify a type when a constraint is mandatory. For example, `minLength` applies only to strings and counts Unicode code points. Unsupported keywords, including `$ref`, fail on registration. For complex assets, pass a bounded object and run the domain validator inside the handler. Offer the detailed schema as a resource.
- Incorrect argument values return `isError: true` with a path such as `$.steps[2]`. For expected failures return `{isError:true, content:[{type:'text', text:'Unknown camera. Choose quay or roof.'}]}`. Unhandled exceptions and invalid result shapes yield a generic JSON-RPC server error. This keeps local paths and stack traces out of model context.
- Register trusted functions only. The handler enforces access to project files and any approval needed before changes. The adapter provides neither sandboxing nor filesystem authorization. Keep destructive operations out of read-only tools. A client should let the user review intended writes.

## Resource limits

| Option | Default | Scope |
| --- | ---: | --- |
| `maxInputBytes` | 2 MiB | One UTF-8 frame before its newline |
| `maxOutputBytes` | 12 MiB | One whole response including JSON, base64 and newline |
| `maxPending` | 8 | Accepted calls and reads, including active work and replies awaiting delivery |
| `timeoutMs` | 90000 | A tool call or resource read, including queue time |
| `writeTimeoutMs` | 15000 | One write before disconnecting a stalled reader |
| `shutdownMs` | 750 | Maximum drain interval after input EOF |

Use a fresh request ID for each call. The adapter accepts safe integers or strings up to 256 encoded JSON bytes. Errors echo valid IDs. When no valid ID is readable, the adapter omits the field as allowed by the [current MCP error format](https://modelcontextprotocol.io/specification/2026-07-28/basic#errors) and the [November 2025 format](https://modelcontextprotocol.io/specification/2025-11-25/basic#errors). Payloads allow depth 64 and 100000 values. Registration allows 2048 schema nodes, depth below 32 and 256 scalar enum entries per field. The catalog is single-page. Keep tool descriptions compact and use search tools for long asset lists.

Handlers run one at a time per server. Discovery and list requests remain available during work. Pass the supplied `signal` to child work, check `signal.throwIfAborted()` before committing a change, and release leases in `finally`. Client cancellation drops queued work or signals the running handler. It suppresses any response that has yet to start writing. A timeout releases the caller. After a timeout or cancellation, an active handler keeps its request ID and slot until it settles. JavaScript cannot preempt synchronous work. Yield during long tasks and bound their memory separately. Before retrying a timed-out edit, inspect the project state.

A slow client can still send cancellation while the adapter waits for stdout. One write is in flight at a time. The adapter waits for the [Node write callback](https://nodejs.org/api/stream.html#writablewritechunk-encoding-callback) and also for `drain` when `write()` returns `false`. Queued replies beyond that one write may total `maxOutputBytes` plus 64 KiB, with up to `max(32, 4 * maxPending)` entries. Above 64 KiB of queued replies the adapter defers new handler execution to leave room for a full preview. Exceeding either queue limit closes the connection and signals outstanding handlers. Keep consuming responses while sending requests.

Pass an outer `signal` to stop the server. Standard input and output can be replaced with dedicated Node streams. Give the adapter exclusive use of both streams. It may destroy the input on early shutdown and the output on a stuck write. A complete frame ends in LF or CRLF. Unfinished input at EOF is discarded.

## Wire compatibility

The [2026-07-28 stdio binding](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio) uses per-request metadata. Supply `io.modelcontextprotocol/protocolVersion` and `io.modelcontextprotocol/clientCapabilities` in `params._meta` on every request. [Discovery](https://modelcontextprotocol.io/specification/2026-07-28/server/discover) and static catalogs carry [private cache hints](https://modelcontextprotocol.io/specification/2026-07-28/server/utilities/caching) for 60 seconds. Resource reads carry a private TTL of zero. The [legacy handshake](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle) accepts `2025-11-25` and `2025-06-18` via `initialize`, followed by `notifications/initialized`. Only legacy clients use `ping`.

Run `node --test spec/mcp-stdio.test.mjs` in the source tree. Separate Windows process checks used [the official TypeScript clients](https://github.com/modelcontextprotocol/typescript-sdk), `@modelcontextprotocol/client` 2.5.0 in automatic, pinned modern and default handshake modes, and `@modelcontextprotocol/sdk` 1.32.2. The fixture exchanged text, PNG, WAV, structured data and binary resources. Those optional clients stay outside the package.
