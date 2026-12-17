# Local asset search

Use `saltkit-webgl/asset-search` to find models, materials and sounds before placing them. The data-only index reads parsed catalog rows once. It imports the shared sound vocabulary and PCM estimator, with no network calls, renderer, audio context or third-party dependency.

```js
import { indexAssets } from 'saltkit-webgl/asset-search'

// Parsed catalogs from assets/catalog.json, materials/view.json and sounds/catalog.json.
const assets = indexAssets({
  models: modelCatalog.entries,
  materials: materialCatalog.entries,
  sounds: soundCatalog.entries,
  rate: 48000
})

const finish = assets.explain('Eichenholz dunkel PBR', { compact: true, limit: 3 })
const table = assets.explain('coffee table', { kind: 'model', maxTriangles: 40_000 })
const rain = assets.search('Regen am Fenster', {
  kind: 'sound', loop: true, strict: true, maxMemory: 16 * 1024 ** 2
})
if (finish.hits.length && !finish.reason) {
  const full = assets.get(finish.hits[0].key)
  console.log(full.maps.color.file, full.license, full.source)
}
```

With several material packs, attach the origin to every entry. `get` preserves your own fields.

```js
const materials = Object.entries(materialCatalogs).flatMap(([pack, catalog]) =>
  catalog.entries.map(row => ({ ...row, pack }))
)
const index = indexAssets({ materials })
const [hit] = index.search('polished marble', { strict: true })
if (hit) console.log(index.get(hit.key).pack)
```

## Agent workflow

1. Ask for three to eight results. Begin with a short subject and qualifiers such as `Teetasse`, `goldener Bilderrahmen`, `Laubbaum`, `rough granite`, `old boat`, `Vogelgezwitscher im Wald` or `Schritte auf Holz`. Use options for budgets and mandatory filters.
2. Prefer `explain(query, {compact:true, limit:3})`. It returns `hits` plus `matched` and `ignored` concepts for the first hit. A partial result can be a useful starting material. If the surface matches oak and misses the requested color, adjust that surface explicitly. For exact requirements use `strict:true` and verify the preview.
3. Short results retain `key`, `kind`, `title`, `category`, `bytes` and `score`. Models may provide `triangles`, sounds `duration` in seconds and `loop`. A known or estimated footprint appears as `memory` in bytes. Regular results can also include `author`, `license` and `style`.
4. Call `get(key)` only for chosen results. It returns a shallow copy of the complete row plus `key` and `kind`, or `null` on a miss. Resolve model and sound files relative to their catalogs. Resolve material maps relative to the owning pack. Preserve full credits and license information for distribution.

| `explain().reason` | Interpretation and recovery |
| --- | --- |
| Absent | Matching normalized terms, exact key or successful browse. Inspect the preview for artistic fit. |
| `partial` | The best hit covers only some terms. Inspect `ignored` before using it. |
| `filtered` | A filter conflict or excluded candidates prevented a match. Recheck kind, category, style, costs and loop requirements. |
| `unknown` | No suitable match or unknown full key. Try a synonym or make a new asset. |
| `invalid` | Invalid input type, budget or option value. Fix the request first. |

`matched` and `ignored` are normalized concepts. They may include two terms from one compound or a broader term such as `dark` inferred from black. A direct ID hit reports the full key. A browse returns empty concept lists. Scores are comparable only within one query.

## Contract

`indexAssets({ models, materials, sounds, rate })` takes optional arrays of entries. Model keys stay unchanged, such as `tevy/motor-scooter`. Material and sound IDs become keys such as `material/brick_moss_001` and `sound/rain-window`. Missing or duplicate keys and non-array catalogs throw `TypeError`. Keep source rows and nested metadata immutable. Rebuild after replacing a catalog.

Use `search(query, options = {})` for a fresh ranked array or `explain(query, options)` for that same array with diagnostics. Use `''` to browse or a complete case-sensitive key to request a specific asset with filters. An unknown key containing `/` returns zero hits. Bare IDs containing an underscore can resolve material or sound rows. Hyphenated bare sound IDs also work. Choose full keys to avoid ambiguity. Invalid types, conflicting filters, invalid limits and malformed budgets return an empty array from `search`.

| Option | Behavior |
| --- | --- |
| `limit` | Nonnegative integer, default 8. Zero returns no hits. |
| `kind` | `'model'`, `'material'` or `'sound'`. |
| `category` | A catalog category such as `'Straße'` or `'Möbel'`. Case and accents are folded. Common English equivalents also work. |
| `style` | A declared style such as `'realistic'`. Omit for materials and sounds without style metadata. |
| `maxBytes` | Inclusive transfer limit per asset. Material bytes sum only `color`, `normal` and `arm`. |
| `maxTriangles` | Inclusive model triangle budget. Materials and sounds add no geometry. |
| `maxMemory` | Inclusive byte budget. Uses declared memory, otherwise estimates RGBA8 material maps with the full mip chain or decoded 32-bit floating-point sound samples. |
| `loop` | Boolean. Restricts the search to sounds marked as suitable for looping when true, other sounds when false. |
| `maxDuration` | Nonnegative finite seconds. Restricts the search to sounds. |
| `strict` | Require all normalized terms to match. Default false. |
| `compact` | Omit author, style and license in the shortlist. Default false. |

Byte and triangle limits are nonnegative integers. Unknown costs fail the corresponding budget. For sound memory estimates, supply the target sample rate in hertz when constructing the index. The default is 48,000 Hz. Actual device and decoder allocations may differ. The search budget applies to one entry. Use the [sound library](sound-library.md) to manage playback and shared memory.

`stats()` returns `total`, `models`, `materials`, `sounds`, `terms`, `postings` and `bytes`. Bytes sum known transfer sizes across the catalog.

## Ranking

The index uses whole words, selected German and English compounds, adjective endings and bilingual synonyms. It scores the key, title, category, optional `tags`, `keywords` and `scientificName`, author, provider and license. Kind and style words in a query act as filters. `Bücher`, `Buecher` and `books` match the same concept. A search for a boat can find a trawler. A trawler search remains specific.

Complete answers take priority. If no bike is tagged old, `old bike` can still find bikes with `reason: 'partial'`. An adjective alone cannot satisfy a missing subject. Sound vocabulary is evaluated separately to distinguish environmental recordings from visual effects. Equal scores favor smaller transfers, then key order. All rows share one packed posting table.

For custom packs, supply the English and German names of the object in `tags` and reserve `category` for its wider group. A fish scan might use `category: 'Tiere'`, `tags: ['fish', 'Makrele', 'mackerel']` and its scientific name. This keeps ambiguous words such as `ray` from matching a light when the request is for fish.

Run `node --test spec/asset-search.test.mjs spec/asset-language.test.mjs` for standalone cases. Additional catalog checks run when the corresponding generated packs are present.
