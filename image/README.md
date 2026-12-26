# @destructwar/image

Resizes, converts, optimizes and recolors images. Made for programs that receive images from other people.

- PNG, JPEG, WebP and AVIF, and the first frame of GIF
- Checks the real content of a file, its size and its pixels before it draws anything
- Removes location, camera and other personal data by default
- Makes PNG files smaller and proves that the picture is the same
- Recolors icons and removes backgrounds with soft edges

## Install

```bash
npm install @destructwar/image
```

It uses [sharp](https://sharp.pixelplumbing.com), which brings its own programs for Windows, macOS and Linux.

## Use

```js
import { Images } from '@destructwar/image';

const images = new Images({ maxBytes: 5_000_000 });
const { data } = await images.process('photo.jpg', { resize: { width: 800 }, format: 'webp' });

const icon = await images.process('icon.png', { recolor: { color: '#ffffff' }, resize: { width: 128 } });
const logo = await images.process('logo.png', { remove: { color: '#000000' } });
const { savedPercent } = await images.optimizePng('screenshot.png');
```

On the command line. Originals are never changed:

```bash
npx destructwar-image info photo.jpg
npx destructwar-image convert Photos --width 800 --to webp --out Small
npx destructwar-image convert Icons --recolor "#ffffff" --out White
npx destructwar-image optimize Icons --out Optimized
```

All options: [API](docs/api.md).

## Known limitations

- Only the first frame of an animation is kept, and the result says so.
- Pictures become 8 bits for each color, in sRGB. `optimizePng` returns 16-bit files as they are.
- Changing colors removes metadata, even with `keepMetadata`.
- Removing the metadata of a JPEG saves it again, which costs a little quality.

## License

[MIT](LICENSE). sharp has the license Apache-2.0, and libvips LGPL-3.0-or-later.
