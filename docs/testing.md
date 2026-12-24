# Testing Salt in the source workspace

Run these commands from the root directory of a prepared source checkout with dev dependencies installed (`npm install --ignore-scripts`). For an installed application, see [Install and run Salt](./install.md).

## After a change

```sh
npm test
```

`npm test` runs three checks in sequence without starting a browser:

1. `node --test --test-concurrency=1 tests/*.test.mjs` runs the deterministic Node test suite under `tests/`.
2. `npm run test:types` runs strict TypeScript checks (`tsc --noEmit --strict --target ES2022 --module NodeNext --moduleResolution NodeNext`) against the `tests/*.types.mts` examples.
3. `npm run check:package` runs `node tools/package.mjs --check`, `node tools/update-ai-reference.mjs --check` and `node tools/check-package.mjs --check` to verify generated entry points, `dist/ai-reference.json`, `manifest.json` and public exports and declarations.

| Goal | Command |
| --- | --- |
| Run the full non-browser test and package check | `npm test` |
| Check TypeScript declaration examples | `npm run test:types` |
| Verify package inventory, exports and AI reference | `npm run check:package` |
| Run a single Node test file | `node --test tests/image-bank.test.mjs` |
| Run selected Node test files sequentially | `node --test --test-concurrency=1 tests/galactic-structure.test.mjs tests/galaxy-warped.test.mjs` |

## Optional browser regressions

With local `esbuild`, `playwright-core` and Chrome installed, two browser scripts check WebGL rendering without network requests:

```sh
node tools/check-deep-field.mjs
node tools/check-materials.mjs
```

See [Drawing large astronomical scenes](./astronomical-scenes.md#reproducing-the-checks) for what these two scripts check. They do not replace device performance measurements on target hardware.
