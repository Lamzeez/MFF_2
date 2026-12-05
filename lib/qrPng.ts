/**
 * Pure-TypeScript PNG encoder for QR code matrices.
 * Produces a standard 8-bit grayscale PNG (uncompressed zlib/DEFLATE)
 * so native Android/iOS and web can save crisp QR images without canvas or
 * native view-capture dependencies.
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let s1 = 1;
  let s2 = 0;
  for (let i = 0; i < bytes.length; i++) {
    s1 = (s1 + bytes[i]) % 65521;
    s2 = (s2 + s1) % 65521;
  }
  return ((s2 << 16) | s1) >>> 0;
}

function writeU32BE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = (value >>> 24) & 0xff;
  target[offset + 1] = (value >>> 16) & 0xff;
  target[offset + 2] = (value >>> 8) & 0xff;
  target[offset + 3] = value & 0xff;
}

function makeChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  writeU32BE(chunk, 0, data.length);
  for (let i = 0; i < 4; i++) {
    chunk[4 + i] = type.charCodeAt(i);
  }
  chunk.set(data, 8);
  const crc = crc32(chunk.subarray(4, 8 + data.length));
  writeU32BE(chunk, 8 + data.length, crc);
  return chunk;
}

function zlibStore(raw: Uint8Array): Uint8Array {
  const maxBlock = 65535;
  const blockCount = Math.max(1, Math.ceil(raw.length / maxBlock));
  const out = new Uint8Array(2 + raw.length + blockCount * 5 + 4);
  // Zlib header (CMF=0x78, FLG=0x01 -> valid FCHECK: 0x7801 % 31 === 0)
  out[0] = 0x78;
  out[1] = 0x01;

  let pos = 2;
  let offset = 0;
  for (let b = 0; b < blockCount; b++) {
    const len = Math.min(maxBlock, raw.length - offset);
    const isFinal = b === blockCount - 1;
    out[pos++] = isFinal ? 0x01 : 0x00;
    out[pos++] = len & 0xff;
    out[pos++] = (len >>> 8) & 0xff;
    const nlen = (~len) & 0xffff;
    out[pos++] = nlen & 0xff;
    out[pos++] = (nlen >>> 8) & 0xff;
    if (len > 0) {
      out.set(raw.subarray(offset, offset + len), pos);
      pos += len;
      offset += len;
    }
  }

  writeU32BE(out, pos, adler32(raw));
  return out;
}

export function buildQrPngBytes(
  modules: ArrayLike<number>,
  dim: number,
  scale = 10,
  marginModules = 4
): Uint8Array {
  if (dim <= 0 || modules.length < dim * dim) {
    throw new Error("Invalid QR matrix dimensions.");
  }

  const totalModules = dim + marginModules * 2;
  const size = totalModules * scale;
  const rowStride = 1 + size;
  const raw = new Uint8Array(size * rowStride);
  raw.fill(0xff);

  for (let py = 0; py < size; py++) {
    const rowStart = py * rowStride;
    raw[rowStart] = 0x00; // PNG filter type 0 (None)
    const modY = Math.floor(py / scale) - marginModules;
    if (modY < 0 || modY >= dim) continue;

    for (let modX = 0; modX < dim; modX++) {
      if (modules[modY * dim + modX] !== 1) continue;
      const startX = rowStart + 1 + (modX + marginModules) * scale;
      for (let dx = 0; dx < scale; dx++) {
        raw[startX + dx] = 0x11;
      }
    }
  }

  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrData = new Uint8Array(13);
  writeU32BE(ihdrData, 0, size);
  writeU32BE(ihdrData, 4, size);
  ihdrData[8] = 8; // 8-bit depth
  ihdrData[9] = 0; // grayscale
  ihdrData[10] = 0;
  ihdrData[11] = 0;
  ihdrData[12] = 0;

  const ihdr = makeChunk("IHDR", ihdrData);
  const idat = makeChunk("IDAT", zlibStore(raw));
  const iend = makeChunk("IEND", new Uint8Array(0));

  const png = new Uint8Array(signature.length + ihdr.length + idat.length + iend.length);
  let cursor = 0;
  png.set(signature, cursor);
  cursor += signature.length;
  png.set(ihdr, cursor);
  cursor += ihdr.length;
  png.set(idat, cursor);
  cursor += idat.length;
  png.set(iend, cursor);
  return png;
}
