'use strict';

// A small QR encoder, byte mode, error correction level L, versions 1 to 5
// (up to 108 bytes of payload). It exists so the share panel can show a code
// with no network call and no third-party library.
//
// Versions 1-5 at level L use a single Reed-Solomon block, which keeps this
// readable. Anything longer than that is reported as too long instead of
// drawing a code that cannot be read.

const DATA_CODEWORDS = { 1: 19, 2: 34, 3: 55, 4: 80, 5: 108 };
const ECC_CODEWORDS = { 1: 7, 2: 10, 3: 15, 4: 20, 5: 26 };
const SIZE = { 1: 21, 2: 25, 3: 29, 4: 33, 5: 37 };
const ALIGNMENT = { 1: [], 2: [18], 3: [22], 4: [26], 5: [30] };
const MASK = 0;

/* ---------- GF(256) ---------- */

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(function buildTables() {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) EXP[i] = EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return EXP[LOG[a] + LOG[b]];
}

function rsGenerator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data, eccLength) {
  const generator = rsGenerator(eccLength);
  const remainder = new Array(eccLength).fill(0);
  for (const byte of data) {
    const factor = byte ^ remainder[0];
    remainder.shift();
    remainder.push(0);
    for (let i = 0; i < eccLength; i += 1) {
      remainder[i] ^= gfMul(generator[i + 1], factor);
    }
  }
  return remainder;
}

// Used by the test: a correct Reed-Solomon block has zero syndromes.
function syndromes(codewords, eccLength) {
  const out = [];
  for (let i = 0; i < eccLength; i += 1) {
    let sum = 0;
    for (const byte of codewords) sum = gfMul(sum, EXP[i]) ^ byte;
    out.push(sum);
  }
  return out;
}

/* ---------- data encoding ---------- */

function pickVersion(byteLength) {
  for (let version = 1; version <= 5; version += 1) {
    const capacity = DATA_CODEWORDS[version];
    // 4 bits mode + 8 bits length + payload, rounded up to whole codewords.
    const needed = Math.ceil((4 + 8 + byteLength * 8) / 8);
    if (needed <= capacity) return version;
  }
  return 0;
}

function toBytes(text) {
  const encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
  if (encoder) return Array.from(encoder.encode(String(text)));
  return Array.from(Buffer.from(String(text), 'utf8'));
}

function dataCodewords(bytes, version) {
  const capacity = DATA_CODEWORDS[version];
  const bits = [];
  const push = (value, length) => {
    for (let i = length - 1; i >= 0; i -= 1) bits.push((value >> i) & 1);
  };
  push(0b0100, 4); // byte mode
  push(bytes.length, 8);
  for (const byte of bytes) push(byte, 8);
  // terminator, then pad to a whole codeword
  const capacityBits = capacity * 8;
  const terminator = Math.min(4, capacityBits - bits.length);
  for (let i = 0; i < terminator; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let value = 0;
    for (let j = 0; j < 8; j += 1) value = (value << 1) | bits[i + j];
    codewords.push(value);
  }
  const pads = [0xec, 0x11];
  let index = 0;
  while (codewords.length < capacity) {
    codewords.push(pads[index % 2]);
    index += 1;
  }
  return codewords;
}

/* ---------- matrix ---------- */

function blankMatrix(size) {
  const matrix = [];
  const reserved = [];
  for (let y = 0; y < size; y += 1) {
    matrix.push(new Array(size).fill(0));
    reserved.push(new Array(size).fill(false));
  }
  return { matrix, reserved };
}

function placeFinder(matrix, reserved, x, y) {
  for (let dy = -1; dy <= 7; dy += 1) {
    for (let dx = -1; dx <= 7; dx += 1) {
      const px = x + dx;
      const py = y + dy;
      if (px < 0 || py < 0 || py >= matrix.length || px >= matrix.length) continue;
      const inRing = dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6;
      const dark = inRing && (dx === 0 || dx === 6 || dy === 0 || dy === 6 || (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4));
      matrix[py][px] = dark ? 1 : 0;
      reserved[py][px] = true;
    }
  }
}

function placeAlignment(matrix, reserved, cx, cy) {
  for (let dy = -2; dy <= 2; dy += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      const dark = Math.max(Math.abs(dx), Math.abs(dy)) !== 1;
      matrix[cy + dy][cx + dx] = dark ? 1 : 0;
      reserved[cy + dy][cx + dx] = true;
    }
  }
}

function placeTiming(matrix, reserved) {
  const size = matrix.length;
  for (let i = 8; i < size - 8; i += 1) {
    const dark = i % 2 === 0 ? 1 : 0;
    matrix[6][i] = dark;
    reserved[6][i] = true;
    matrix[i][6] = dark;
    reserved[i][6] = true;
  }
}

function formatBits(mask) {
  // Level L is 01.
  const data = (0b01 << 3) | mask;
  let value = data << 10;
  for (let i = 4; i >= 0; i -= 1) {
    if ((value >>> (10 + i)) & 1) value ^= 0b10100110111 << i;
  }
  return ((data << 10) | value) ^ 0b101010000010010;
}

function placeFormat(matrix, reserved, mask) {
  const size = matrix.length;
  const bits = formatBits(mask);
  const bit = (i) => ((bits >> i) & 1) === 1;
  for (let i = 0; i <= 5; i += 1) {
    matrix[8][i] = bit(i) ? 1 : 0;
    reserved[8][i] = true;
  }
  matrix[8][7] = bit(6) ? 1 : 0;
  reserved[8][7] = true;
  matrix[8][8] = bit(7) ? 1 : 0;
  reserved[8][8] = true;
  matrix[7][8] = bit(8) ? 1 : 0;
  reserved[7][8] = true;
  for (let i = 9; i <= 14; i += 1) {
    matrix[14 - i][8] = bit(i) ? 1 : 0;
    reserved[14 - i][8] = true;
  }
  for (let i = 0; i <= 7; i += 1) {
    matrix[size - 1 - i][8] = bit(i) ? 1 : 0;
    reserved[size - 1 - i][8] = true;
  }
  for (let i = 8; i <= 14; i += 1) {
    matrix[8][size - 15 + i] = bit(i) ? 1 : 0;
    reserved[8][size - 15 + i] = true;
  }
  // the always-dark module
  matrix[size - 8][8] = 1;
  reserved[size - 8][8] = true;
}

function maskBit(mask, x, y) {
  switch (mask) {
    case 0:
      return (x + y) % 2 === 0;
    case 1:
      return y % 2 === 0;
    case 2:
      return x % 3 === 0;
    case 3:
      return (x + y) % 3 === 0;
    case 4:
      return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
    case 5:
      return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6:
      return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    default:
      return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
  }
}

function placeData(matrix, reserved, codewords, mask) {
  const size = matrix.length;
  let bitIndex = 0;
  const totalBits = codewords.length * 8;
  const bitAt = (index) => {
    if (index >= totalBits) return 0;
    const byte = codewords[index >> 3];
    return (byte >> (7 - (index & 7))) & 1;
  };
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // skip the vertical timing column
    for (let step = 0; step < size; step += 1) {
      const y = upward ? size - 1 - step : step;
      for (let column = 0; column < 2; column += 1) {
        const x = right - column;
        if (reserved[y][x]) continue;
        let value = bitAt(bitIndex);
        bitIndex += 1;
        if (maskBit(mask, x, y)) value ^= 1;
        matrix[y][x] = value;
      }
    }
    upward = !upward;
  }
  return bitIndex;
}

// Builds the code. Returns { size, matrix } or { error }.
function encode(text) {
  const bytes = toBytes(text);
  const version = pickVersion(bytes.length);
  if (!version) return { error: 'too-long', maxBytes: DATA_CODEWORDS[5] - 2 };
  const data = dataCodewords(bytes, version);
  const ecc = rsEncode(data, ECC_CODEWORDS[version]);
  const codewords = data.concat(ecc);
  const size = SIZE[version];
  const { matrix, reserved } = blankMatrix(size);

  placeFinder(matrix, reserved, 0, 0);
  placeFinder(matrix, reserved, size - 7, 0);
  placeFinder(matrix, reserved, 0, size - 7);
  for (const centre of ALIGNMENT[version]) placeAlignment(matrix, reserved, centre, centre);
  placeTiming(matrix, reserved);
  placeFormat(matrix, reserved, MASK);
  placeData(matrix, reserved, codewords, MASK);

  return { size, matrix, version, mask: MASK, codewords, ecc: ECC_CODEWORDS[version], data };
}

module.exports = { encode, syndromes, rsEncode, rsGenerator, dataCodewords, pickVersion, toBytes, SIZE };
