import path from 'node:path';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import Exif from '../src/exif.js';
import {translate} from '../src/translate.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

main();

async function main() {
  const input = path.join(__dirname, './img/test.jpeg'); // new URL('./test.jpeg', import.meta.url); //
  console.time();
  const file = fs.readFileSync(input);
  console.log({file});
  const exif = new Exif(file.buffer);
  // const tags = exif.getSeg();
  const out = exif.parse();
  console.timeEnd();
  console.log({out}, 'main');
  const trans = translate(out); // const arr = tiff.getThumbnail();
  console.log({trans}, 'main');
}
