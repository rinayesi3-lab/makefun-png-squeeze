// png-squeeze entry: each screenshot rewritten losslessly as the smallest PNG this program finds.
//   1. its forms: palette (three orders), grey, grey and alpha, RGB, RGBA, a tRNS key where one holds;
//   2. each form's filter strategies screened by zlib, the smallest kept;
//   3. the winner's filtered rows written by an optimal-parsing deflate (deflate.mjs), kept only when smaller than
//      zlib's own stream, and every answer decoded again and compared with the screenshot before it is written.
// Deterministic: the work is fixed by the data, never by the clock.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { squeeze } from './squeeze.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const png = squeeze(new Uint8Array(readFileSync(join(I, id, 'image.png'))));
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'image.png'), png);
}
