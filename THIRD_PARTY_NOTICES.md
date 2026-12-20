# Third-party notices

These notices apply only to the third-party packages named below. They grant no license to original GhostShift work. See the [npm lockfile](package-lock.json) for resolved package versions and integrity hashes.

## p-map benchmark controls

[p-map](https://github.com/sindresorhus/p-map) by Sindre Sorhus and contributors, MIT.

| Local npm alias | Upstream release |
| --- | --- |
| `pmap-702` | [p-map 7.0.2](https://github.com/sindresorhus/p-map/tree/v7.0.2) |
| `pmap-703` | [p-map 7.0.3](https://github.com/sindresorhus/p-map/tree/v7.0.3) |
| `pmap-705` | [p-map 7.0.5](https://github.com/sindresorhus/p-map/tree/v7.0.5) |
| `pmap-706` | [p-map 7.0.6](https://github.com/sindresorhus/p-map/tree/v7.0.6) |

The benchmark draws on an existing upstream report and fixes. dbas-dn reported retained abort listeners in [issue #75](https://github.com/sindresorhus/p-map/issues/75). liuhanqu contributed listener cleanup in [PR #81](https://github.com/sindresorhus/p-map/pull/81). rajanpanth addressed already-aborted signals in [PR #91](https://github.com/sindresorhus/p-map/pull/91).

All four npm releases include the following text in their `license` file.

```text
MIT License

Copyright (c) Sindre Sorhus <sindresorhus@gmail.com> (https://sindresorhus.com)

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

## Time offsets and memory readings

The isolated comparisons copy each dependency's MIT license alongside its entry point. Exact release aliases and their npm integrity values appear in the [lockfile](package-lock.json).

| Local npm alias | Upstream release | Copyright | License file |
| --- | --- | --- | --- |
| `ms-200` | [ms 2.0.0](https://www.npmjs.com/package/ms/v/2.0.0) | 2016 Zeit, Inc. | `node_modules/ms-200/license.md` |
| `ms-213` | [ms 2.1.3](https://www.npmjs.com/package/ms/v/2.1.3) | 2020 Vercel, Inc. | `node_modules/ms-213/license.md` |
| `bytes-300` | [bytes 3.0.0](https://www.npmjs.com/package/bytes/v/3.0.0) | 2012–2014 TJ Holowaychuk, 2015 Jed Watson | `node_modules/bytes-300/LICENSE` |
| `bytes-312` | [bytes 3.1.2](https://www.npmjs.com/package/bytes/v/3.1.2) | 2012–2014 TJ Holowaychuk, 2015 Jed Watson | `node_modules/bytes-312/LICENSE` |

## Omega

[Future AGI Omega](https://github.com/future-agi/omega) packages `@future-agi/omega-core`, `@future-agi/omega-memory` and `@future-agi/omega-sdk`, plus the transitive `@future-agi/omega-studio-protocol`, all version 1.5.0. Copyright 2026 Future AGI, Inc. Each package includes the [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0) in `LICENSE`.

## Development tools and types

- [TypeScript](https://github.com/microsoft/TypeScript) 7.1.2 and its platform-specific compiler packages, Microsoft Corporation, Apache-2.0. See `node_modules/typescript/LICENSE` and `node_modules/typescript/NOTICE.txt` for the compiler and included third-party components.
- [@types/node](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/node) 24.19.5, copyright (c) Microsoft Corporation, MIT. See `node_modules/@types/node/LICENSE`.
- [undici-types](https://github.com/nodejs/undici) 7.24.6, a transitive dependency of `@types/node`, copyright (c) Matteo Collina and Undici contributors, MIT. See `node_modules/undici-types/LICENSE`.
