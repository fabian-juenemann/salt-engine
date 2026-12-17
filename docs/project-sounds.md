# Project recordings

`openProjectSounds` is a local Node module for adding your own music, dialogue and effects to a project. The host chooses one private project folder. A tool can inspect a small inbox, preview an import, store a copy and read it later by sound id. The module uses Node built-ins and the existing [sound index](./sound-library.md). It starts no player, decoder, network request or external process.

## One recording from disk to a scene

Run the following code in a Node host next to this document. The imports are relative to the source tree. The project root comes from host configuration, outside the tool arguments.

```js
import {openProjectSounds} from '../engine/project-sounds.mjs'
import {indexSounds} from '../engine/sound-search.js'

const project = await openProjectSounds(projectRoot, {
  reserved: installedSounds.map(row => row.id)
})
```

The first open creates `inbox/` and `sounds/` if needed. Put a recording named `pier.wav` directly into `inbox/`. Inspect the proposed entry before publishing it to the private catalog.

```js
const files = await project.inbox()
const take = {
  file: 'pier.wav', id: 'my-pier', title: 'Steps on the pier',
  category: 'footsteps', tags: ['wood', 'water', 'Steg'],
  author: 'Field recording team', license: 'private'
}
const preview = await project.import({...take, dryRun: true})
const {entry} = await project.import(take)
const sounds = indexSounds([...installedSounds, ...await project.list()])
const matches = sounds.search('Schritte Holz')
const clip = await project.read('sound/my-pier')
```

Use `sound/my-pier` as a scene cue. A host that needs the media receives a fresh `Uint8Array` in `clip.bytes` and the verified catalog row in `clip.entry`. A successful import copies the encoded data unchanged and leaves the inbox recording in place. Changing the inbox recording later leaves the imported copy intact. Give another take a fresh id.

## API

All operations return promises. Each method accepts a final optional `{signal}` for cancellation. A signal supplied when opening the project also applies to every subsequent operation.

| Call | Result |
|---|---|
| `inbox()` | Sorted direct children as `{file,bytes}`. This checks names and file type. Preview verifies the format and limits. |
| `list()` | Sorted array of immutable entries. Reads the private catalog only. |
| `import(request, options)` | `{entry,dryRun}`. Preview and commit use the same format, ownership, conflict and capacity checks. A preview has no write lock or reservation. |
| `read(id, options)` | `{entry,bytes}`. Verifies identity, byte count, SHA-256, rate, channel count and duration. Accepts an id or `sound/id`. |

Use a short lowercase filename ending in `.wav` or `.mp3`. Both its stem and the destination id must match `[a-z0-9][a-z0-9_-]{0,63}`. Windows device names, `constructor` and `prototype` are excluded. The id defaults to the filename stem. The stored filename is the chosen id with the original extension. Include existing ids in `reserved` to prevent project recordings from shadowing an installed shelf.

The request accepts `file`, `id`, `title`, `category`, `tags`, `loop`, `author`, `license`, `source` and `dryRun`. Only `file` is required. Title defaults to the id, category to `sfx`, tags to an empty list and loop to false. Use up to 16 short tags. The loop flag records an author hint. It does not repair loop boundaries. The importer takes descriptive text from these inputs only. It adds measured `duration` in seconds, `rate` in Hz, `channels`, encoded `bytes` and `sha256`.

### Private by default

An uncredited recording gets license `private`, author `unspecified` and source `local:filename.wav` or `local:filename.mp3`. A different license label requires an explicit author and source. Supply a local recording reference or a public HTTPS credit URL without credentials. A source is descriptive text and grants no right to open another file. These fields are declarations by the contributor. The module cannot determine who owns a recording or whether a particular distribution is permitted.

`sounds/.project-sounds.json` is a private version 1 catalog with standard entries, a project marker and an integrity checksum. It is separate from the public `catalog.json`. Keep the project directory out of static hosting and release globs. For an explicitly selected scene sound, a host can take only the bytes from `read` and construct a minimal runtime entry. Keep private metadata out of the public bundle and review required credits separately. The media bytes may contain their own ID3 tags, embedded art or RIFF metadata. Clean sensitive embedded information before putting a file in the inbox if the media will be shared.

## Budgets and longer music

| Host option | Default | Upper bound |
|---|---:|---:|
| `maxEntries` | 128 | 1,024 |
| `maxBytes` per encoded file | 8 MiB | 256 MiB |
| `maxTotalBytes` across imported media | 64 MiB | 8 GiB |
| `maxDuration` per file | 120 s | 86,400 s |

For a 15 minute MP3, allow enough encoded bytes as well as time. Reopen with consistent host settings. A stricter configuration can reject a catalog whose existing entries exceed the lower limits.

```js
const music = await openProjectSounds(projectRoot, {
  reserved: installedSounds.map(row => row.id),
  maxDuration: 900,
  maxBytes: 48 * 1024 ** 2,
  maxTotalBytes: 128 * 1024 ** 2
})
```

A 15 minute stereo 48 kHz 16-bit PCM take needs about 165 MiB in WAV form. Such a take needs higher byte limits than the MP3 example. The importer allocates one bounded buffer per simultaneous file read. Serialize large requests on a low-memory host. A browser playback budget is independent. Consider streaming long music from an explicitly staged location. Full decoded stereo PCM at 48 kHz for 900 seconds occupies about 330 MiB.

## Supported audio

- Little-endian RIFF/WAVE files with one format and one complete data chunk, mono or stereo, 8 to 192 kHz. Integer PCM accepts 8, 16, 24 or 32 bits. IEEE float accepts finite 32-bit samples. Common extensible headers and auxiliary padded chunks are accepted.
- MPEG-1, 2 and 2.5 Layer III. The parser scans at least two consecutive whole frames with a constant channel count and sample rate. Bitrate may vary. It skips a leading ID3v2 tag and a trailing ID3v1 tag. A corroborated Xing or Info frame count allows gapless trimming with recognized LAME, Lavc or Lavf delay and padding. Other files use frame duration and may include encoder padding.
- This is a structural probe. Malformed compressed payloads can still fail in a decoder. Free-format MP3, unusual trailing tags, truncated files, RF64 and compressed WAV need preparation outside the assistant. The module never transcodes the source.

## Storage and error handling

Choose a private, ordinary local directory. Each directory component is checked and its filesystem identity retained. The module rejects symlinks, Windows junctions, changes in resolved paths, multiple links to the same file, special files and replaced project directories. It verifies opened handles against the file before and after bounded reads. It never uses an entry from the catalog as a path without validating its id and filename.

The host must control filesystem access. Node's portable filesystem API cannot identify every vendor-specific reparse tag or prevent all races with a privileged local writer replacing directories. Keep the project outside network drives, cloud placeholders and directories writable by untrusted accounts. The checksum catches accidental changes. It does not authenticate a local editor.

Publication uses an exclusive staging file, a new single-owner recording and an atomic catalog update. The first publication requires local hard-link support. Only this project's validated manifest can be updated. Concurrent imports recheck ids and total size while holding the writer slot. Unrelated or pre-existing media are never replaced. Cancellation before the commit leaves the old catalog visible. After a process crash an orphan recording or `.project-sounds.part` can remain. The host should verify no writer is active, inspect and back up those files, then resolve the conflict before retrying. The importer never takes ownership of an unknown stale file.

`ProjectSoundError` carries a short `code` and an input pointer such as `/file`, `/id` or `/maxDuration`. Common codes include `limit`, `format`, `metadata`, `reserved`, `exists`, `missing`, `unsafe`, `busy` and `corrupt`. Cancellation uses the signal's reason. The inbox scan stops after 4,096 directory entries and the private manifest is bounded to 4 MiB.

## Checks and design sources

Run `node --test spec/project-sounds.test.mjs`. Fixtures cover storage, both indexes, cancellation, concurrent writers, altered bytes, forged catalog paths, hard links and redirected directories. A compact MPEG-2.5 fixture exercises a 900 second duration. The optional shelf test checks a real recording of each supported type. In a separate local comparison on 13 December 2026, the structural probe agreed with the channel count and sample rate of all 249 installed clips. All durations agreed within a microsecond of the rounded catalog values.

- [music-metadata](https://github.com/Borewit/music-metadata) and [codec-parser](https://github.com/eshaz/codec-parser) informed the split between technical measurements and contributor metadata, and the use of per-frame MPEG timing.
- The [McGill WAVE specification](https://www.mmsp.ece.mcgill.ca/Documents/AudioFormats/WAVE/WAVE.html) describes RIFF chunk layout and extensible sample formats. [music-metadata's MPEG parser](https://github.com/Borewit/music-metadata/blob/master/lib/mpeg/MpegParser.ts) and [FFmpeg's MP3 demuxer](https://github.com/FFmpeg/FFmpeg/blob/master/libavformat/mp3dec.c) document Xing placement and encoder timing fields. No external parser or executable is bundled or invoked.
- [Node filesystem operations](https://nodejs.org/api/fs.html) and [Microsoft's reparse point overview](https://learn.microsoft.com/en-us/windows/win32/fileio/reparse-points) describe the filesystem operations and platform limits behind the local checks. The module follows the project scene store's file identity and ownership approach.
