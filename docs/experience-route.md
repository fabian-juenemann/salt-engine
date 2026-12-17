# experience-route

## Start from a scene with the right behavior

Call salt_examples with a short German or English description. Pass the returned key and a zero-based doc index to read its source. For local UIs index docs/experiences.json once.

```js
import {indexExperiences} from 'saltkit-webgl/experience-search'
import {experienceURL} from 'saltkit-webgl/experience-route'
const index = indexExperiences(rows)
const first = index.search('Landung mit Autopilot', {limit:1}).hits[0]
if (first) console.log(experienceURL(first.id, {base:'/lab/'}))
```

In Node supply an absolute HTTP or HTTPS base. In a document the default root is its current directory. `experienceIds` enumerates every registered key. Pass a params dictionary to set a camera or initial scene.

## Cost and checks

The metadata is small. A launch URL needs a separately hosted lab directory with media. Search works offline.

Check that the best match is flight and that search loads no textures or GLB files.
