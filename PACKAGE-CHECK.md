# Salt 2.3.0 archive check

The source release includes this check outside the npm archive. Keeping
the digest separate avoids a file that would have to contain its own
digest. The archive is generated locally. There is no registry upload.

| Field | Value |
| --- | --- |
| Source version | 2.3.0 |
| Build tools | Node.js 24.19.0, npm 11.17.0, libnpmpack 9.1.10 |
| SHA256 | `65b4772c82acde95767023df7bd1f94484bced3a58f880a7e8fc5cbb4b5f8e7a` |
| Compressed bytes | 7,052,312 |
| Member bytes | 19,365,905 |
| Files | 1,880 |
| Typed entry points | 456 |
| Runtime exports at the root | 333 |

The offline check called npm's `libnpmpack` with `dryRun`, `offline` and
`ignoreScripts` enabled and parsed the tar stream in memory. All 1,880
members matched the source checkout byte for byte. The 1,879 payload
entries matched the lengths and digests in `manifest.json`. The remaining
member is the manifest itself.

Because every member equals its file in the checkout, the module checks
ran on the checkout with Three.js from the host. The root loaded with
333 runtime exports, and 400 of the other public subpaths loaded one by
one in Node.js. The declaration file and the JavaScript file of all 456
typed entry points (455 distinct pairs) exist. The four explicitly
blocked legacy paths were rejected. The checkout also passed the
ordinary Node and TypeScript resolution checks in `npm run check:package`.

These checks do not exercise installation on disk,
npm cache behaviour, or another version of npm. To repeat a local
installation, follow the [installation guide](docs/install.md) with
a clean checkout, then check the resulting archive against the digest
above. Keep the Git commit with your results.
