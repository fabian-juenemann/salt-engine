# Find an asset without loading its media

## Choose the search scope first

Use `salt_assets` for installed keys. `salt_find` searches descriptions and metadata. Its default auto mode checks local entries first and can send a short search phrase to public providers when it finds no suitable match. For sensitive text choose `scope local` or `salt_assets`. Do not put paths, private project names or credentials in a public search. Remote records are candidates. Keep the source, creator and license with each asset and review the original page before importing.

```sh
npx --no-install salt find "Regen" --scope local --kind sound
npx --no-install salt find "Kopfsteinpflaster" --scope both --kind texture --limit 3
npx --no-install salt find "wind in pines" --scope online --kind sound --license cc0 --maxBytes 600000
npx --no-install salt find "piano" --scope online --kind music --license attribution
```

Remote results default to CC0. The attribution option can include CC BY entries. Local licenses vary. A maximum byte count hides remote entries without a known size. Download size does not describe decoded GPU memory. Inspect the chosen asset with the target device budget and prefer a smaller mip chain first.

## Providers and boundaries

[Poly Haven](https://polyhaven.com/our-api) supplies model, HDR environment and PBR metadata. [ambientCG](https://docs.ambientcg.com/api/v2/full_json/) includes textures and terrain. Audio uses [Openverse](https://api.openverse.org/v1/audio/) and [Wikimedia Commons](https://www.mediawiki.org/wiki/API:Imageinfo). The effect index pairs engine recipes with curated resource pages from [Unity Labs](https://unity.com/blog/engine-platform/free-vfx-image-sequences-flipbooks) and [JangaFX](https://jangafx.com/software/embergen/download/free-vdb-animations). VDB volumes need conversion for browser playback.

Queries use a fixed list of metadata endpoints. The tool does not download the media, run remote code or convert remote IDs into installed keys. Check provider status and partial results when a search is empty. The cache is local to the running server and expires. Start a new session to clear it.
