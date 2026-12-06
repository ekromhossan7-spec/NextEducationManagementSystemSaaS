const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array | null {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    return null;
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

export function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

export function randomHex(byteLength: number): string {
  return bytesToHex(randomBytes(byteLength));
}

export function randomInt(min: number, max: number): number {
  const range = max - min;
  if (range <= 0) return min;
  const maxUnbiased = Math.floor(0x100000000 / range) * range;
  const buf = new Uint32Array(1);
  while (true) {
    globalThis.crypto.getRandomValues(buf);
    if (buf[0] < maxUnbiased) {
      return min + (buf[0] % range);
    }
  }
}

export function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  return timingSafeEqualBytes(textEncoder.encode(a), textEncoder.encode(b));
}

export async function sha256Bytes(input: string | Uint8Array): Promise<Uint8Array> {
  const data = typeof input === 'string' ? textEncoder.encode(input) : new Uint8Array(input);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return new Uint8Array(digest);
}

export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  return bytesToHex(await sha256Bytes(input));
}

export async function aesGcmEncryptHex(plaintext: string, seedBytes: Uint8Array): Promise<string> {
  const iv = randomBytes(12);
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    new Uint8Array(seedBytes),
    { name: 'AES-GCM' },
    false,
    ['encrypt']
  );
  const cipherBuffer = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: new Uint8Array(iv), tagLength: 128 },
    key,
    textEncoder.encode(plaintext)
  );
  const combined = new Uint8Array(cipherBuffer);
  const ciphertext = combined.subarray(0, combined.length - 16);
  const tag = combined.subarray(combined.length - 16);
  return `${bytesToHex(iv)}:${bytesToHex(tag)}:${bytesToHex(ciphertext)}`;
}

export async function aesGcmDecryptHex(ciphertext: string, seedBytes: Uint8Array): Promise<string> {
  if (!ciphertext || typeof ciphertext !== 'string') return '';
  const parts = ciphertext.split(':');
  if (parts.length !== 3) return '';
  try {
    const iv = hexToBytes(parts[0]);
    const tag = hexToBytes(parts[1]);
    const encrypted = hexToBytes(parts[2]);
    if (!iv || !tag || !encrypted || iv.length !== 12 || tag.length !== 16) return '';

    const combined = new Uint8Array(encrypted.length + tag.length);
    combined.set(encrypted, 0);
    combined.set(tag, encrypted.length);

    const key = await globalThis.crypto.subtle.importKey(
      'raw',
      new Uint8Array(seedBytes),
      { name: 'AES-GCM' },
      false,
      ['decrypt']
    );
    const plainBuffer = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(iv), tagLength: 128 },
      key,
      combined
    );
    return textDecoder.decode(plainBuffer);
  } catch {
    return '';
  }
}

const PBKDF2_ITERATIONS = 100_000;

async function derivePbkdf2Bits(
  password: string,
  salt: Uint8Array,
  iterations: number,
  keyLengthBytes: number
): Promise<Uint8Array> {
  const baseKey = await globalThis.crypto.subtle.importKey(
    'raw',
    textEncoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await globalThis.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: new Uint8Array(salt),
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    keyLengthBytes * 8
  );
  return new Uint8Array(bits);
}

// Pure-TypeScript RFC 7914 scrypt fallback (N=16384, r=8, p=1) for verifying legacy hashes
function salsa20_8(B: Uint32Array): void {
  const x = new Uint32Array(B);
  for (let i = 8; i > 0; i -= 2) {
    let t = (x[0] + x[12]) | 0; x[4] ^= (t << 7) | (t >>> 25);
    t = (x[4] + x[0]) | 0; x[8] ^= (t << 9) | (t >>> 23);
    t = (x[8] + x[4]) | 0; x[12] ^= (t << 13) | (t >>> 19);
    t = (x[12] + x[8]) | 0; x[0] ^= (t << 18) | (t >>> 14);

    t = (x[5] + x[1]) | 0; x[9] ^= (t << 7) | (t >>> 25);
    t = (x[9] + x[5]) | 0; x[13] ^= (t << 9) | (t >>> 23);
    t = (x[13] + x[9]) | 0; x[1] ^= (t << 13) | (t >>> 19);
    t = (x[1] + x[13]) | 0; x[5] ^= (t << 18) | (t >>> 14);

    t = (x[10] + x[6]) | 0; x[14] ^= (t << 7) | (t >>> 25);
    t = (x[14] + x[10]) | 0; x[2] ^= (t << 9) | (t >>> 23);
    t = (x[2] + x[14]) | 0; x[6] ^= (t << 13) | (t >>> 19);
    t = (x[6] + x[2]) | 0; x[10] ^= (t << 18) | (t >>> 14);

    t = (x[15] + x[11]) | 0; x[3] ^= (t << 7) | (t >>> 25);
    t = (x[3] + x[15]) | 0; x[7] ^= (t << 9) | (t >>> 23);
    t = (x[7] + x[3]) | 0; x[11] ^= (t << 13) | (t >>> 19);
    t = (x[11] + x[7]) | 0; x[15] ^= (t << 18) | (t >>> 14);

    t = (x[0] + x[3]) | 0; x[1] ^= (t << 7) | (t >>> 25);
    t = (x[1] + x[0]) | 0; x[2] ^= (t << 9) | (t >>> 23);
    t = (x[2] + x[1]) | 0; x[3] ^= (t << 13) | (t >>> 19);
    t = (x[3] + x[2]) | 0; x[0] ^= (t << 18) | (t >>> 14);

    t = (x[5] + x[4]) | 0; x[6] ^= (t << 7) | (t >>> 25);
    t = (x[6] + x[5]) | 0; x[7] ^= (t << 9) | (t >>> 23);
    t = (x[7] + x[6]) | 0; x[4] ^= (t << 13) | (t >>> 19);
    t = (x[4] + x[7]) | 0; x[5] ^= (t << 18) | (t >>> 14);

    t = (x[10] + x[9]) | 0; x[11] ^= (t << 7) | (t >>> 25);
    t = (x[11] + x[10]) | 0; x[8] ^= (t << 9) | (t >>> 23);
    t = (x[8] + x[11]) | 0; x[9] ^= (t << 13) | (t >>> 19);
    t = (x[9] + x[8]) | 0; x[10] ^= (t << 18) | (t >>> 14);

    t = (x[15] + x[14]) | 0; x[12] ^= (t << 7) | (t >>> 25);
    t = (x[12] + x[15]) | 0; x[13] ^= (t << 9) | (t >>> 23);
    t = (x[13] + x[12]) | 0; x[14] ^= (t << 13) | (t >>> 19);
    t = (x[14] + x[13]) | 0; x[15] ^= (t << 18) | (t >>> 14);
  }
  for (let i = 0; i < 16; i++) {
    B[i] = (B[i] + x[i]) | 0;
  }
}

function scryptBlockMix(B: Uint32Array, BOff: number, Y: Uint32Array, r: number): void {
  const X = new Uint32Array(16);
  const lastBlockOff = BOff + (2 * r - 1) * 16;
  for (let i = 0; i < 16; i++) X[i] = B[lastBlockOff + i];

  for (let i = 0; i < 2 * r; i++) {
    const srcOff = BOff + i * 16;
    for (let k = 0; k < 16; k++) X[k] ^= B[srcOff + k];
    salsa20_8(X);
    const destOff = ((i & 1) === 0 ? i >>> 1 : r + (i >>> 1)) * 16;
    for (let k = 0; k < 16; k++) Y[destOff + k] = X[k];
  }
}

async function verifyLegacyScryptHash(password: string, saltStr: string, originalHex: string): Promise<boolean> {
  const originalBytes = hexToBytes(originalHex);
  if (!originalBytes) return false;

  const N = 16384;
  const r = 8;
  const blockWords = 32 * r; // 256 words = 1024 bytes
  const bBytes = await derivePbkdf2Bits(password, textEncoder.encode(saltStr), 1, blockWords * 4);
  const B = new Uint32Array(blockWords);
  const bView = new DataView(bBytes.buffer, bBytes.byteOffset, bBytes.byteLength);
  for (let i = 0; i < blockWords; i++) {
    B[i] = bView.getUint32(i * 4, true);
  }

  const V = new Uint32Array(N * blockWords);
  const Y = new Uint32Array(blockWords);
  for (let i = 0; i < N; i++) {
    V.set(B, i * blockWords);
    scryptBlockMix(B, 0, Y, r);
    B.set(Y);
  }
  for (let i = 0; i < N; i++) {
    const j = (B[(2 * r - 1) * 16] >>> 0) & (N - 1);
    const vOff = j * blockWords;
    for (let k = 0; k < blockWords; k++) B[k] ^= V[vOff + k];
    scryptBlockMix(B, 0, Y, r);
    B.set(Y);
  }

  const outBytes = new Uint8Array(blockWords * 4);
  const outView = new DataView(outBytes.buffer);
  for (let i = 0; i < blockWords; i++) {
    outView.setUint32(i * 4, B[i], true);
  }
  const dk = await derivePbkdf2Bits(password, outBytes, 1, originalBytes.length);
  return timingSafeEqualBytes(dk, originalBytes);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await derivePbkdf2Bits(password, salt, PBKDF2_ITERATIONS, 32);
  return `pbkdf2:${PBKDF2_ITERATIONS}:${bytesToHex(salt)}:${bytesToHex(derived)}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (!storedHash || typeof storedHash !== 'string') return false;

  if (storedHash.startsWith('pbkdf2:')) {
    const parts = storedHash.split(':');
    if (parts.length !== 4) return false;
    const iterations = Number(parts[1]);
    const salt = hexToBytes(parts[2]);
    const original = hexToBytes(parts[3]);
    if (!Number.isInteger(iterations) || iterations < 1000 || !salt || !original) return false;
    const derived = await derivePbkdf2Bits(password, salt, iterations, original.length);
    return timingSafeEqualBytes(derived, original);
  }

  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  if (!salt || !originalHex) return false;
  return verifyLegacyScryptHash(password, salt, originalHex);
}

export function base64ToUtf8(base64: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return textDecoder.decode(bytes);
}

export function utf8ByteLength(text: string): number {
  return textEncoder.encode(text).byteLength;
}
