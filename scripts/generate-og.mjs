import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, '../public');
const logoPath = path.join(publicDir, 'brand/macka-radio-dark.png');
const pngOut = path.join(publicDir, 'og.png');
const jpgOut = path.join(publicDir, 'og.jpg');

const W = 1200;
const H = 630;
const logoSize = 430;

fs.mkdirSync(publicDir, { recursive: true });

const logo = await sharp(logoPath)
  .resize(logoSize, logoSize, { fit: 'contain' })
  .png()
  .toBuffer();

const image = sharp({
  create: {
    width: W,
    height: H,
    channels: 3,
    background: '#000000',
  },
}).composite([
  {
    input: logo,
    left: Math.round((W - logoSize) / 2),
    top: Math.round((H - logoSize) / 2),
  },
]);

await image.clone().png().toFile(pngOut);
await image.clone().jpeg({ quality: 92 }).toFile(jpgOut);

console.log('og images generated');
