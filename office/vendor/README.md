# Code of others that the office page loads

The page loads no code from the internet: a page that can start and stop bots must not run what a CDN sends it.
What it needs is kept here.

## three (0.188.0, MIT)

From the npm package `three@0.188.0`. The package was fetched from `registry.npmjs.org` on 2026-12-28 and its
sha512 was checked against the registry's own `dist.integrity` before these files were taken out of it:

- `build/three.module.js`, `build/three.core.js`: unchanged.
- `examples/jsm/controls/OrbitControls.js`, `examples/jsm/geometries/RoundedBoxGeometry.js`: one line changed in
  each, `from 'three'` to `from './three.module.js'`, so the page needs no import map.
- `LICENSE`: unchanged.

sha256 of the files as they are kept here:

```
39285d39d35cc2200d6f702a4ecdd72289ee905fdc47efee823b3b254221e25d  three.module.js
d1b39908842386771ba74ea324af1e0e9778f9c3667a95fb2e4bef07038519a7  three.core.js
6a07fcb47f668ed8de06761abb566aaf7ddb02010b839daf0901cb3e8415d465  OrbitControls.js
8b982e6cf69d31b81b41b4b314c1d198f02eb13528b0973993309ab76226df1a  RoundedBoxGeometry.js
8b378ebe60e2fe500158cb0ac71cb5e8b7d92953c2abcc63a0eb90499653b5bc  LICENSE
```
