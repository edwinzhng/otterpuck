import {
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RepeatWrapping,
} from "three";

const size = 256;

// Pack two brush sizes, focused light and wave displacement into one seamless tile.
// All renderers sample the same immutable pixels, including the portrait previews.
const paintTile = (): DataTexture => {
  const pixels = new Uint8Array(size * size * 4).fill(128);
  let seed = 347;
  const random = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const strokes = (channel: number, count: number, radius: number): void => {
    for (let i = 0; i < count; i++) {
      const x = random() * size;
      const y = random() * size;
      const slope = (random() - 0.5) * (channel ? 0.42 : 1.6);
      const width = radius * (0.45 + random() * 0.55);
      const length = width * (channel ? 7 : 2.1);
      const pigment = random() * 255;
      for (let u = -length; u <= length; u++) {
        const tip = u / length;
        const half = width * Math.sqrt(1 - tip * tip);
        const row = y + slope * u + tip * tip * width * 0.6;
        for (let v = -half; v < half; v++) {
          const index =
            ((Math.floor(row + v) & 255) * size + (Math.floor(x + u) & 255)) *
              4 +
            channel;
          const opacity =
            (0.38 + random() * 0.32) * Math.min(1, half - Math.abs(v));
          pixels[index] += (pigment - pixels[index]) * opacity;
        }
      }
    }
  };
  strokes(0, 1350, 9);
  strokes(1, 7600, 2);

  const points = Array.from({ length: 64 }, () => [
    0.12 + random() * 0.76,
    0.12 + random() * 0.76,
  ]);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * Math.PI * 2,
        v = (y / size) * Math.PI * 2;
      const wave =
        Math.sin(u * 2 + v) +
        0.6 * Math.cos(v * 3 - u) +
        0.23 * Math.sin(u * 5 + v * 4);
      const px = x / 32 + wave * 0.24;
      const py =
        y / 32 + Math.sin(v + u * 3) * 0.25 + Math.cos(v * 4 - u * 2) * 0.12;
      let near = 9,
        next = 9;
      for (let j = Math.floor(py) - 1; j <= Math.floor(py) + 1; j++)
        for (let i = Math.floor(px) - 1; i <= Math.floor(px) + 1; i++) {
          const point = points[(j & 7) * 8 + (i & 7)];
          const distance = (px - i - point[0]) ** 2 + (py - j - point[1]) ** 2;
          next = Math.min(next, Math.max(near, distance));
          near = Math.min(near, distance);
        }
      const index = (y * size + x) * 4;
      const edge = Math.sqrt(next) - Math.sqrt(near);
      pixels[index + 2] = 255 / (1 + edge * edge * 155);
      pixels[index + 3] = 128 + wave * 68;
    }
  }
  const texture = new DataTexture(pixels, size, size);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
};

let tile: DataTexture | undefined;
export const surfaceTexture = (): DataTexture => (tile ??= paintTile());
