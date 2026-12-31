// Everything is encrypted here before it leaves the phone. Both the room id and
// the key come from the pairing code, so the server only ever sees scrambled bytes.
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // no 0/O, 1/I/L
const LENGTH = 20; // about 99 bits
const enc = new TextEncoder();
const dec = new TextDecoder();

export function newCode() {
  let out = '';
  while (out.length < LENGTH) {
    const [b] = crypto.getRandomValues(new Uint8Array(1));
    if (b < 248) out += ALPHABET[b % 31]; // 248 = 31 * 8, keeps the pick unbiased
  }
  return out;
}

// Accepts a bare code, a spaced-out code or a whole invite link. Null if it isn't one.
export function parseCode(text) {
  const raw = text.includes('join=') ? text.split('join=')[1] : text;
  const code = raw.toUpperCase().replace(/[\s-]/g, '');
  return code.length === LENGTH && [...code].every((c) => ALPHABET.includes(c)) ? code : null;
}

export const prettyCode = (code) => code.match(/.{5}/g).join('-');

export async function deriveRoom(code) {
  const hash = await crypto.subtle.digest('SHA-256', enc.encode('two-of-us/room/' + code));
  const id = [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const base = await crypto.subtle.importKey('raw', enc.encode(code), 'HKDF', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: enc.encode('two-of-us/key') },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  return { id, key };
}

// Layout before encryption: 4-byte length, JSON, then optional picture bytes.
export async function seal(key, data, blob = new Uint8Array()) {
  const json = enc.encode(JSON.stringify(data));
  const plain = new Uint8Array(4 + json.length + blob.length);
  new DataView(plain.buffer).setUint32(0, json.length);
  plain.set(json, 4);
  plain.set(blob, 4 + json.length);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
  const out = new Uint8Array(12 + body.length);
  out.set(iv);
  out.set(body, 12);
  return out;
}

export async function open(key, bytes) {
  const plain = new Uint8Array(await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytes.slice(0, 12) }, key, bytes.slice(12)));
  const n = new DataView(plain.buffer).getUint32(0);
  return { data: JSON.parse(dec.decode(plain.subarray(4, 4 + n))), blob: plain.subarray(4 + n) };
}
