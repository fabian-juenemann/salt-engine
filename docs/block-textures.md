# Block compression while loading

A picture arrives as WebP and usually ends as RGBA8 on the graphics card: 42.7 MiB for 4096 × 2048 texels with mipmaps. `BlockEncoder` turns it into BC7, BC5 or BC4 blocks on the graphics card, a slice per frame, and measures the result. A picture that loses too much stays as it is. The download does not change.

```js
import { Stage } from 'saltkit-webgl/runtime'
import { ImageBank } from 'saltkit-webgl/image-bank'
import { BlockEncoder } from 'saltkit-webgl/block-textures'

const canvas = document.querySelector('canvas')
if (!canvas) throw Error('Missing canvas')
const stage = new Stage({ canvas })
const blocks = stage.own(new BlockEncoder(stage, { budgetMs: 2 }))
const bank = stage.own(new ImageBank({ blocks }))
const lease = bank.acquire('mars.webp', { width: 4096, height: 2048 })
const map = await lease.ready
```

`map` is ready with the decoded picture, as in a bank without an encoder. When its blocks are complete, the same object takes them over and `map.isCompressedTexture` becomes true. Materials keep their reference, and shaders read both in the same way. If the device, the size or the rule says no, nothing changes. Pass `blocks: false` for a view that must stay exact. `createCubemapSky({ blocks })` does the same for the six faces of a sky.

## Formats

| Picture | Blocks | Bytes per texel | Extension |
| --- | --- | ---: | --- |
| colour, solid alpha | BC7, modes 6, 5 and 1 | 1 | [EXT_texture_compression_bptc](https://registry.khronos.org/webgl/extensions/EXT_texture_compression_bptc/) |
| two channels, `rgOnly` | BC5 | 1 | [EXT_texture_compression_rgtc](https://registry.khronos.org/webgl/extensions/EXT_texture_compression_rgtc/) |
| one channel, `redOnly` | BC4 | 0.5 | EXT_texture_compression_rgtc |

RGBA8 takes 4 bytes per texel, RG8 2 and R8 1. Every level of the mip chain is encoded. WebGL requires a width and height in multiples of four. Other sizes, pictures with transparency and devices without the extension keep the usual texture. That includes most phones, which offer ETC2 and ASTC. A colour picture in sRGB uses the sRGB variant of BC7, so the card converts it while filtering, exactly as before. Its small levels are averaged in linear light.

BC7 mode 6 draws one line of 16 colours through a block. Mode 1 draws two shorter lines through two parts of the block and serves the few blocks that one line cannot hold. Mode 5 holds pure black. The layouts and weights follow the [BPTC](https://registry.khronos.org/OpenGL/extensions/EXT/EXT_texture_compression_bptc.txt) and [RGTC](https://registry.khronos.org/OpenGL/extensions/EXT/EXT_texture_compression_rgtc.txt) specifications.

## The measured rule

The shader computes the error of every block with the arithmetic of the decoder. A picture passes if the largest level has

- a signal to noise ratio of at least `minPsnr`, by default 44 dB. The root mean square error is then 1.6 steps of 255, and
- a root mean square error above `blockRms`, by default 8 steps of 255, in no more than `share` of its blocks, by default one in a thousand.

`encode()` resolves with `psnr`, `worst`, `over` and a `reason`: `'mean error'`, `'block error'`, `'transparent'`, `'unsupported'`, `'too slow'` or `'context lost'`. It stops as soon as the picture cannot pass any more. The shader also counts the texels that it has drawn. If a program or a target fails, the picture stays as it is.

## Work per frame

A slice draws blocks into an integer target and copies them to a pixel buffer. A later frame reads the buffer, one read for up to eight slices. The finished texture goes up in one piece, a cube face by face. On an integrated Radeon 740M, that took about 1 ms of processor time for 4096 × 2048 texels and cost no frame. Filling the texture slice by slice was slower there: the first piece took 18 to 36 ms, probably because the browser clears the whole texture first. `budgetMs` limits the time per frame, for the processor and for the card where timer queries exist. It takes a function, for example a larger budget while nothing moves. A budget of 0 pauses the work, and so does a hidden page. Encoding needs no time from the frame loop and works while the stage rests. If the slices of one picture keep the encoder waiting for more than `limitMs`, that picture keeps its usual texture. After two in a row, the device has no graphics card worth the name, and the encoder switches itself off. Frames that only spread the work do not count.

### Why it waits for a quiet moment

A read waits until the browser's graphics process has carried out everything that the page has queued before, even if the slice itself is finished. Chrome 159 sends the request behind the rest. While a large app linked its programs, one read stopped the page for up to 240 ms. So the encoder sets a fence behind each frame. It reads and sends in the task that finds this fence signalled, and only if the page has drawn, linked and uploaded nothing in between. On a page that comes to rest, that is the next frame. The first picture also checks three programs and three targets. Each of these questions gets a frame of its own, and the answer holds for later pictures. After `idleMs` without work the buffers go. The programs stay until `dispose()` or a lost context, because linking them again would stop the page.

A card that never rests answers too late for that. After half a second, the encoder accepts that a frame has been drawn in between, but it still needs a whole second without a new program, texture or geometry. A picture then takes much longer, and nobody waits for it. An app that knows its loading phases and flights can also return a budget of 0 for them.

The blocks also stay in main memory. Three.js uploads them again after a lost context, without a second download or decode. The decoded picture is closed, which frees at least three times as much.

`encode(pixels, view)` works without a bank. The rows of `pixels` must already have the order of the texture, which for a flipped picture means `imageOrientation: 'flipY'`. The caller keeps `pixels` and disposes of the texture. With `into: map`, no new texture appears: `map` takes over the blocks and keeps its own filters.

Run `node --test tests/block-textures.test.mjs` for the rule, the scheduling and every way back to the usual texture. The tests simulate WebGL. The bits themselves need a graphics card.
