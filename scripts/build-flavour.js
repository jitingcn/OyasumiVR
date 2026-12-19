import { readFileSync } from 'node:fs';

export const flavours = ['Dev', 'Standalone', 'Steam'];
export const flavourFile = 'resources/build-flavour';

export function readBuildFlavour() {
  const flavour = readFileSync(flavourFile, 'utf8').trim();
  if (!flavours.includes(flavour)) throw new Error(`Invalid build flavour in ${flavourFile}`);
  return flavour;
}
