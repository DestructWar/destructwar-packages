# Architecture

```
design/icons.mjs      the drawings: the only place to edit artwork
design/shapes.mjs     drawing helpers
scripts/path.mjs      exact clipping of stroke paths
scripts/catalog.mjs   combines drawings and state badges
scripts/generate.mjs  writes src/data, assets and the preview
scripts/sheet.mjs     contact sheets for review
src/                  the library
```

After editing a drawing, run `npm run generate`, `npm run build` and `npm test`.

- **An icon is one path string.** Every shape is a stroke, so color and stroke width can change without new artwork.
- **State variants are cut, not masked.** The base path is split where the badge goes, so the cut ends keep round caps and the result needs no mask or ID in the page.
- **Tests check the files, not the code that made them.** They decode each PNG and verify its size, color, transparency and margin, and compare every pair of icons for similarity.
