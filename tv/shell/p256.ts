import { bytesToBigInt } from './bytes.ts';

/**
 * Verificação ECDSA P-256 (secp256r1, FIPS 186-4) em TypeScript puro, com BigInt (Chromium 67+).
 * Reserva para quando `crypto.subtle` não existe no contexto da TV.
 *
 * Só VERIFICA: tudo o que passa por aqui é público (chave pública, manifest, assinatura), então
 * tempo constante não importa. Conferido nos testes contra o `node:crypto` com chaves aleatórias,
 * assinaturas adulteradas e entradas fora da faixa.
 *
 * Sem literais `123n`: o tsconfig mira ES2018 e o TypeScript recusa a sintaxe; `BigInt('…')` dá o
 * mesmo resultado em tempo de execução.
 */

const hex = (h: string): bigint => BigInt(`0x${h}`);
const ZERO = BigInt(0);
const ONE = BigInt(1);
const TWO = BigInt(2);
const THREE = BigInt(3);
const FOUR = BigInt(4);
const EIGHT = BigInt(8);

const P = hex('ffffffff00000001000000000000000000000000ffffffffffffffffffffffff');
const N = hex('ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
const B = hex('5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b');
const GX = hex('6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296');
const GY = hex('4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5');

/** Ponto em coordenadas jacobianas (x = X/Z², y = Y/Z³). Z = 0 é o ponto no infinito. */
interface Jacobian {
  x: bigint;
  y: bigint;
  z: bigint;
}

const INFINITY: Jacobian = { x: ONE, y: ONE, z: ZERO };

function mod(a: bigint, m: bigint): bigint {
  const r = a % m;
  return r < ZERO ? r + m : r;
}

/** Inverso modular por Euclides estendido (m primo, a ≠ 0 mod m). */
function invert(a: bigint, m: bigint): bigint {
  let r0 = mod(a, m);
  let r1 = m;
  let s0 = ONE;
  let s1 = ZERO;
  while (r1 !== ZERO) {
    const q = r0 / r1;
    [r0, r1] = [r1, r0 - q * r1];
    [s0, s1] = [s1, s0 - q * s1];
  }
  return mod(s0, m);
}

function double(p: Jacobian): Jacobian {
  if (p.z === ZERO || p.y === ZERO) return INFINITY;
  // dbl-2001-b (a = -3).
  const delta = mod(p.z * p.z, P);
  const gamma = mod(p.y * p.y, P);
  const beta = mod(p.x * gamma, P);
  const alpha = mod(THREE * (p.x - delta) * (p.x + delta), P);
  const x3 = mod(alpha * alpha - EIGHT * beta, P);
  const z3 = mod((p.y + p.z) * (p.y + p.z) - gamma - delta, P);
  const y3 = mod(alpha * (FOUR * beta - x3) - EIGHT * gamma * gamma, P);
  return { x: x3, y: y3, z: z3 };
}

function add(p: Jacobian, q: Jacobian): Jacobian {
  if (p.z === ZERO) return q;
  if (q.z === ZERO) return p;
  const z1z1 = mod(p.z * p.z, P);
  const z2z2 = mod(q.z * q.z, P);
  const u1 = mod(p.x * z2z2, P);
  const u2 = mod(q.x * z1z1, P);
  const s1 = mod(p.y * q.z * z2z2, P);
  const s2 = mod(q.y * p.z * z1z1, P);
  const h = mod(u2 - u1, P);
  const r = mod(s2 - s1, P);
  if (h === ZERO) return r === ZERO ? double(p) : INFINITY;
  const hh = mod(h * h, P);
  const hhh = mod(h * hh, P);
  const v = mod(u1 * hh, P);
  const x3 = mod(r * r - hhh - TWO * v, P);
  const y3 = mod(r * (v - x3) - s1 * hhh, P);
  const z3 = mod(p.z * q.z * h, P);
  return { x: x3, y: y3, z: z3 };
}

/** u1·G + u2·Q numa passada só (truque de Shamir). */
function mulAdd(u1: bigint, g: Jacobian, u2: bigint, q: Jacobian): Jacobian {
  const gq = add(g, q);
  let acc = INFINITY;
  const bits = Math.max(u1.toString(2).length, u2.toString(2).length);
  for (let i = bits - 1; i >= 0; i--) {
    acc = double(acc);
    const shift = BigInt(i);
    const b1 = (u1 >> shift) & ONE;
    const b2 = (u2 >> shift) & ONE;
    if (b1 === ONE && b2 === ONE) acc = add(acc, gq);
    else if (b1 === ONE) acc = add(acc, g);
    else if (b2 === ONE) acc = add(acc, q);
  }
  return acc;
}

function isOnCurve(x: bigint, y: bigint): boolean {
  return mod(y * y - (x * x * x - THREE * x + B), P) === ZERO;
}

/**
 * Confere uma assinatura ECDSA P-256 com SHA-256.
 * @param publicKey ponto não comprimido (65 bytes: 0x04 ‖ x ‖ y), o formato `raw` do WebCrypto
 * @param digest SHA-256 da mensagem (32 bytes)
 * @param signature r ‖ s (64 bytes), o formato do WebCrypto (IEEE P1363), não DER
 */
export function verifyP256Pure(
  publicKey: Uint8Array,
  digest: Uint8Array,
  signature: Uint8Array,
): boolean {
  if (publicKey.length !== 65 || publicKey[0] !== 0x04) return false;
  if (digest.length !== 32 || signature.length !== 64) return false;

  const qx = bytesToBigInt(publicKey.subarray(1, 33));
  const qy = bytesToBigInt(publicKey.subarray(33, 65));
  if (qx >= P || qy >= P || !isOnCurve(qx, qy)) return false;

  const r = bytesToBigInt(signature.subarray(0, 32));
  const s = bytesToBigInt(signature.subarray(32, 64));
  if (r < ONE || r >= N || s < ONE || s >= N) return false;

  // O hash tem 256 bits, o mesmo tamanho de N: não precisa truncar, só reduzir.
  const e = mod(bytesToBigInt(digest), N);
  const w = invert(s, N);
  const u1 = mod(e * w, N);
  const u2 = mod(r * w, N);

  const point = mulAdd(u1, { x: GX, y: GY, z: ONE }, u2, { x: qx, y: qy, z: ONE });
  if (point.z === ZERO) return false;
  const zInv = invert(point.z, P);
  const x = mod(point.x * zInv * zInv, P);
  return mod(x, N) === r;
}
