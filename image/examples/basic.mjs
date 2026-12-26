// Draws a white circle, colors it, and makes the file smaller. No files are read or written.
import sharp from 'sharp';
import { Images } from '@destructwar/image';

const circle = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><circle cx="128" cy="128" r="100" fill="#fff"/></svg>')).png({ compressionLevel: 0 }).toBuffer();
const images = new Images(); const info = await images.inspect(circle); console.log(`${info.format}, ${info.width} x ${info.height}, ${info.bytes} bytes`);
const icon = await images.process(circle, { recolor: { color: '#ff8800' }, resize: { width: 128 } }); const { before, after } = await images.optimizePng(icon.data); console.log(`Orange, ${icon.width} x ${icon.height}, ${before} bytes, ${after} after optimizing`);
