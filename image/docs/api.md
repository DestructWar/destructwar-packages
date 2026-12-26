# API

## `new Images(options)`

| Option | Default | Meaning |
| --- | --- | --- |
| `maxBytes` | 20 MB | Size of the file |
| `maxPixels` | 40 million | Width times height |
| `maxSide` | 16,384 | Longest side |
| `timeoutMs` | 30,000 | Time for each step |
| `concurrency` | 2 | Images at the same time |
| `maxWaiting` | 100 | Images waiting for their turn. Above this: `BUSY` |
| `formats` | all | Formats that are accepted |
| `allowSvg` | false | Accept SVG. Only for files you trust |

An input is a file name or the bytes of a file.

## `process(input, options)`

Returns `{ data, format, width, height, notes }`. The steps happen in this order:

| Option | Meaning |
| --- | --- |
| `trim` | Cuts off a border of one color |
| `resize` | `width`, `height`, `fit` (`inside`, `cover`, `contain`, `fill`), `enlarge`, `sharpPixels` |
| `replace` | `{ from, to, tolerance }`, or several |
| `remove` | `{ color, tolerance }`. Without a tolerance, edges stay soft |
| `recolor` | `{ color, shade }` for a shape on a transparent background |
| `background` | Fills transparent parts |
| `format`, `quality`, `lossless`, `colors` | How to save. JPEG gets a white background |
| `keepMetadata` | Keeps EXIF and XMP |
| `signal` | Stops between steps |

A color is `#rgb` or `#rrggbb`. A tolerance is from 0 to 100, as a share of the largest possible difference.

## `inspect(input)`

`format`, `width`, `height`, `bytes`, `frames`, `transparent`, `density` and `metadata`, which says whether the file contains a location, a camera or a time.

## `optimizePng(input)`

Tries several ways to pack a PNG, compares every visible pixel, and returns the smallest file: `{ data, before, after, savedPercent }`. It never returns a larger one.

## `processBatch(images, options)`

`inputs` (files and folders), `folder`, `options`, `optimize`, `overwrite`, `signal`, `onFile`. Returns one result for each file, with `output` or `error`.

## Errors

`ImageError` has a `code`: `INVALID_OPTION`, `NOT_AN_IMAGE`, `NOT_ALLOWED`, `TOO_LARGE`, `DAMAGED`, `TIMEOUT`, `BUSY` or `EXISTS`. The messages can be shown to users.
