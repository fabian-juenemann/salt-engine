# Static photogrammetry portrait

Open `/scan/` in the example lab. Drag to orbit and use the wheel, pinch or the two zoom buttons to change distance. The arrow keys rotate the camera. Keys 1 through 4 choose portrait, profile, upper body and detail. Home resets the camera and lights. The three-dimensional subject stays still. The separate animated portrait uses a different asset.

## Credit and scope

[HSRD-100 by Digital Reality Lab][drCredit] (www.digitalrealitylab.com), licensed under [CC BY 4.0][by].

The source is [HSR0040-Body-004, LOD0][hsrData], revision `9cc5e9c138dd310dc88c95c80e5db0a3ecb7971a`. The two derived files `examples/scans/bust.bin` and `examples/scans/bust.webp` retain CC BY 4.0. Changes include a bust crop, coordinate conversion, separate reductions for the head and jacket, position quantization, new texture coordinates, color reprojection and compression. The viewer smooths small capture spikes in the hair after restoring the texture coordinates. The gallery preview `examples/covers/scan.webp` is a lit rendering of the same bust and also retains CC BY 4.0. Keep the credit, license link and change description with these files.

[Digital Reality Lab][dr] reports signed releases for the participants. The [dataset card][hsr] describes intended use and limitations. The scan demonstrates local rendering. It does not imply endorsement by the person or the studio. These asset terms grant no rights to the surrounding application code.

## Conversion

| Property | Input | Local derivative |
| --- | ---: | ---: |
| Positions before texture seams | 499,954 | 57,096 |
| Triangles | 999,996 | 113,485 |
| Diffuse texture | 8,192 × 8,192 RGB | 2,560 × 2,560 WebP |
| Bytes | 118,462,815 for the source ZIP | 793,464 for the mesh and 1,004,572 for the texture |

The two assets total 1,798,036 bytes on disk. A decoded RGBA8 texture at this size needs 25 MiB before mip levels. The mesh contains 80,493 head triangles and 32,992 chest triangles. The viewer derives smooth normals on the welded geometry, then expands the texture seams to 92,300 render vertices. The mesh uses one material and one visible draw. Shadow updates require an additional depth draw.

The importer reads the OBJ and diffuse PNG from the verified ZIP as streams. Meshoptimizer locks the shared boundary during the two reductions. A planar chart grows across adjacent triangles until orientation, resolution class or overlap would break the projection. A closest-point query on the original mesh transfers the photo coordinates to each new texel. The importer groups those coordinates by source row, decodes two RGB scanlines at a time and interpolates color. This avoids decoding the full source image into a 192 MiB pixel buffer. Each chart has a margin to limit color leakage between islands during filtering.

The gzip stream in `bust.bin` wraps a little-endian SSB1 payload. A 24-byte header stores the magic, atlas width, position units per metre and the vertex, triangle and chart counts. Three signed 16-bit deltas per vertex reconstruct positions modulo 65,536. Each chart header stores two component indices, resolution and triangle count as four unsigned 16-bit integers, followed by two float32 offsets. Its corners use 16-bit index deltas across the full stream. The shader receives ordinary indexed geometry and UVs. No scan-specific decoder runs in the shader.

## Lighting and limits

A hemisphere supplies diffuse fill. The first two controls move the directional key horizontally and vertically. The other controls change the strength of the self-shadow and rear light. The 1,536² shadow map is reused for camera movement, changes to shadow strength and changes to rim brightness. The stage requests frames on input, resize and context restoration.

Photographed highlights and shadows remain in the color map. Changing the lights adds a live shading response to those recorded colors. Eyes and hair are captured surface detail. They have no separate eyeballs, eyelids, simulated strands or expression rig. The close view can reveal limited detail around the hairline and reflective eyes. The camera range keeps the cut through the lower body out of view.

## Reproducing the result

The source checkout includes the reduced files. A normal example build uses them directly. The optional conversion requires the project development dependencies, Node.js and access to the pinned source ZIP. Run one of the following from the project root.

- `node tools/scan.mjs` downloads only the named LOD0 archive to a guarded scratch directory and removes it after conversion.
- `node tools/scan.mjs path/to/HSR0040-Body-004-Scan-LOD0.zip` checks and reads an existing archive in place. It leaves the original intact.

Both options use `reserve(250)` before work and output. They require a 250 MiB disk allowance on top of the project reserve. The expected ZIP SHA-256 is `a5ea5bf1429ecc09fd52685789846ab61dd51ae19edecd5619474927044506af`. The importer writes its counts and output digests to `checks/scan-import.json`. WebP bytes can vary across encoder versions.

Run `node tools/check-scan.mjs` to validate the example in a local browser. The checker uses a temporary standalone build and records screenshots and measurements under `checks/scan*`. Runtime requests for the scan stay local. The credit links point to the source and license pages.

[drCredit]: https://www.digitalrealitylab.com/3d-human-datasets/
[by]: https://creativecommons.org/licenses/by/4.0/
[hsrData]: https://huggingface.co/datasets/digitalrealitylab/HSRD-100/tree/9cc5e9c138dd310dc88c95c80e5db0a3ecb7971a/data/HSR0040/HSR0040-Body-004/scans
[dr]: https://www.digitalrealitylab.com/blog/hsrd-100/
[hsr]: https://huggingface.co/datasets/digitalrealitylab/HSRD-100/blob/9cc5e9c138dd310dc88c95c80e5db0a3ecb7971a/README.md
