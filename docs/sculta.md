# Make an object from measurements

## Optional local modeling

Install `sculta-3d@0.4.6` separately in a development project. It is an optional GPL-3.0-or-later command line peer. A browser build includes the GLB for each selected object. The modeling program stays on the authoring machine. Check the [project and license](https://github.com/wrong-nebula/sculta) before distributing a toolchain.

```sh
npm install --save-dev --save-exact sculta-3d@0.4.6
npx --no-install salt call salt_sculta '{}' --root my-scene
```

Use `salt_sculta` with a project root. Empty arguments report availability and a two-part example. This tool is available to project sessions. A read-only catalog session cannot write objects.

```json
{
  "action": "create",
  "id": "console",
  "title": "Desk console",
  "dryRun": true,
  "scene": true,
  "script": "case_body = box(0.36, 0.18, 0.062, at=(0,0,0.031)) | mat(\"satin\", color=(0.2,0.26,0.31), metallic=0.76, roughness=0.32)"
}
```

For the CLI save that object as request.json and pass it as standard input to `salt call salt_sculta - --root my-scene`. Supply dimensions in metres. Z up becomes Y up on export. Check the bounds, materials, triangles, file bytes and decoded cost. Repeat with `dryRun` set to false after inspection. Use the returned model key in the World objects map. The original source and GLB share a project record. Reusing an ID reports a collision. Use actions `list` and `read` to review earlier work and use a fresh id for a revision.

## Limits and examples

The local CLI runs in a bounded child process with a timeout. Keep scripts below 32 KiB and GLB output below 12 MiB. Treat all generated geometry as untrusted until inspected. For a larger example inspect [the lens and camera body](../examples/rangefinder.sculta) and its [World scene](../examples/rangefinder.scene.json). Import the model under the name `rangefinder` before building that scene. See the [language reference](https://github.com/wrong-nebula/sculta/blob/main/docs/reference/language-and-formats.md) for modeling syntax.
