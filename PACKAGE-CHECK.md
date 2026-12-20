# Salt 2.2.0 archive check

The source release includes this check outside the npm archive. Keeping
the digest separate avoids a file that would have to contain its own
digest. The archive is generated locally. There is no registry upload.

| Field | Value |
| --- | --- |
| Source version | 2.2.0 |
| Build tools | Node.js 24.19.0, npm 11.17.0, libnpmpack 9.1.10 |
| SHA256 | `286ffacbe43baad1144f3fc73a88b5c5de68f136c98161f426f6be39b4e6b058` |
| Compressed bytes | 6,865,716 |
| Member bytes | 18,842,840 |
| Files | 1,837 |
| Typed entry points | 441 |
| Runtime exports at the root | 333 |

The offline check called npm's `libnpmpack` with `dryRun`, `offline` and
`ignoreScripts` enabled and parsed the tar stream in memory. All 1,837
members matched the source checkout byte for byte. The 1,836 payload
entries matched the lengths and digests in `manifest.json`. The remaining
member is the manifest itself.

A separate module loader read the package exports and the modules from
the archive. Three.js came from the host. It loaded the root and 14
public subpaths, checked shared bindings, verified all 441 pairs of
JavaScript and declaration files and rejected all four explicitly
blocked legacy paths. The source checkout also passed the ordinary Node
and TypeScript resolution checks in `npm run check:package`.

The in-memory consumer check does not exercise installation on disk,
npm cache behaviour, or another version of npm. To repeat a local
installation, follow the [installation guide](docs/install.md) with
a clean checkout, then check the resulting archive against the digest
above. Keep the Git commit with your results.
