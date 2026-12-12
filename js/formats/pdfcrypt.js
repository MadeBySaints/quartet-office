/* Standard PDF security handler (ISO 32000), dependency-free.

   It supports the password-based Standard handler: RC4 40/128-bit (R2-R4),
   AES-128 (R4) and AES-256 (R5/R6). Passwords are used only to derive the file
   key; nothing is written back to the file. MD5, RC4, SHA-256, SHA-384,
   SHA-512 and AES-CBC live here so the reader can stay synchronous and the
   tests can run under node:test without Web Crypto. */
(function(root){
  "use strict";

  const PAD = Uint8Array.from([
    0x28, 0xBF, 0x4E, 0x5E, 0x4E, 0x75, 0x8A, 0x41, 0x64, 0x00, 0x4E, 0x56,
    0xFF, 0xFA, 0x01, 0x08, 0x2E, 0x2E, 0x00, 0xB6, 0xD0, 0x68, 0x3E, 0x80,
    0x2F, 0x0C, 0xA9, 0xFE, 0x64, 0x53, 0x69, 0x7A
  ]);

  function bytesOf(value){
    if(!value) return new Uint8Array(0);
    if(value instanceof Uint8Array) return value;
    if(typeof ArrayBuffer !== "undefined" && value instanceof ArrayBuffer) return new Uint8Array(value);
    if(ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    if(Array.isArray(value)) return Uint8Array.from(value);
    if(typeof value === "string") return new TextEncoder().encode(value);
    return new Uint8Array(0);
  }

  function concat(list){
    let size = 0;
    list.forEach(part => { size += part.length; });
    const out = new Uint8Array(size);
    let at = 0;
    list.forEach(part => { out.set(part, at); at += part.length; });
    return out;
  }

  function utf8(text){ return new TextEncoder().encode(String(text == null ? "" : text)); }

  function u32le(value){
    return Uint8Array.of(value & 255, (value >>> 8) & 255, (value >>> 16) & 255, (value >>> 24) & 255);
  }

  /* --------------------------------------------------------------- MD5 */

  const MD5_S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
  const MD5_K = (function(){
    const out = new Uint32Array(64);
    for(let i = 0; i < 64; i++) out[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296);
    return out;
  })();

  function md5(value){
    const data = bytesOf(value);
    const bitLength = data.length * 8;
    const padded = new Uint8Array(((data.length + 8) >> 6) * 64 + 64);
    padded.set(data);
    padded[data.length] = 0x80;
    const view = new DataView(padded.buffer);
    view.setUint32(padded.length - 8, bitLength >>> 0, true);
    view.setUint32(padded.length - 4, Math.floor(bitLength / 4294967296), true);

    let a0 = 0x67452301, b0 = 0xEFCDAB89, c0 = 0x98BADCFE, d0 = 0x10325476;
    const m = new Uint32Array(16);
    for(let at = 0; at < padded.length; at += 64){
      for(let i = 0; i < 16; i++) m[i] = view.getUint32(at + i * 4, true);
      let a = a0, b = b0, c = c0, d = d0;
      for(let i = 0; i < 64; i++){
        let f, g;
        if(i < 16){ f = (b & c) | (~b & d); g = i; }
        else if(i < 32){ f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
        else if(i < 48){ f = b ^ c ^ d; g = (3 * i + 5) % 16; }
        else { f = c ^ (b | ~d); g = (7 * i) % 16; }
        const sum = (a + f + MD5_K[i] + m[g]) >>> 0;
        const next = (b + ((sum << MD5_S[i]) | (sum >>> (32 - MD5_S[i])))) >>> 0;
        a = d; d = c; c = b; b = next;
      }
      a0 = (a0 + a) >>> 0; b0 = (b0 + b) >>> 0;
      c0 = (c0 + c) >>> 0; d0 = (d0 + d) >>> 0;
    }
    const out = new Uint8Array(16);
    const outView = new DataView(out.buffer);
    [a0, b0, c0, d0].forEach((value, i) => outView.setUint32(i * 4, value, true));
    return out;
  }

  /* -------------------------------------------------------------- SHA-2 */

  const SHA256_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ]);

  function rotr32(value, bits){ return (value >>> bits) | (value << (32 - bits)); }

  function sha256(value){
    const data = bytesOf(value);
    const length = data.length;
    const padded = new Uint8Array((((length + 9) + 63) >> 6) * 64);
    padded.set(data);
    padded[length] = 0x80;
    const view = new DataView(padded.buffer);
    const bits = length * 8;
    view.setUint32(padded.length - 8, Math.floor(bits / 4294967296));
    view.setUint32(padded.length - 4, bits >>> 0);
    const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const w = new Uint32Array(64);
    for(let at = 0; at < padded.length; at += 64){
      for(let i = 0; i < 16; i++) w[i] = view.getUint32(at + i * 4);
      for(let i = 16; i < 64; i++){
        const s0 = rotr32(w[i - 15], 7) ^ rotr32(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rotr32(w[i - 2], 17) ^ rotr32(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
      for(let i = 0; i < 64; i++){
        const S1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (hh + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
        const S0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        hh = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0;
      h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
      h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0;
      h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
    }
    const out = new Uint8Array(32);
    const outView = new DataView(out.buffer);
    h.forEach((value, i) => outView.setUint32(i * 4, value));
    return out;
  }

  /* SHA-512 with BigInt. It is only used for R6 passwords, so clarity beats
     speed; the loop count is small and the largest input is a few KB. */
  const MASK64 = (1n << 64n) - 1n;
  const SHA512_K = [
    0x428a2f98d728ae22n, 0x7137449123ef65cdn, 0xb5c0fbcfec4d3b2fn, 0xe9b5dba58189dbbcn,
    0x3956c25bf348b538n, 0x59f111f1b605d019n, 0x923f82a4af194f9bn, 0xab1c5ed5da6d8118n,
    0xd807aa98a3030242n, 0x12835b0145706fben, 0x243185be4ee4b28cn, 0x550c7dc3d5ffb4e2n,
    0x72be5d74f27b896fn, 0x80deb1fe3b1696b1n, 0x9bdc06a725c71235n, 0xc19bf174cf692694n,
    0xe49b69c19ef14ad2n, 0xefbe4786384f25e3n, 0x0fc19dc68b8cd5b5n, 0x240ca1cc77ac9c65n,
    0x2de92c6f592b0275n, 0x4a7484aa6ea6e483n, 0x5cb0a9dcbd41fbd4n, 0x76f988da831153b5n,
    0x983e5152ee66dfabn, 0xa831c66d2db43210n, 0xb00327c898fb213fn, 0xbf597fc7beef0ee4n,
    0xc6e00bf33da88fc2n, 0xd5a79147930aa725n, 0x06ca6351e003826fn, 0x142929670a0e6e70n,
    0x27b70a8546d22ffcn, 0x2e1b21385c26c926n, 0x4d2c6dfc5ac42aedn, 0x53380d139d95b3dfn,
    0x650a73548baf63den, 0x766a0abb3c77b2a8n, 0x81c2c92e47edaee6n, 0x92722c851482353bn,
    0xa2bfe8a14cf10364n, 0xa81a664bbc423001n, 0xc24b8b70d0f89791n, 0xc76c51a30654be30n,
    0xd192e819d6ef5218n, 0xd69906245565a910n, 0xf40e35855771202an, 0x106aa07032bbd1b8n,
    0x19a4c116b8d2d0c8n, 0x1e376c085141ab53n, 0x2748774cdf8eeb99n, 0x34b0bcb5e19b48a8n,
    0x391c0cb3c5c95a63n, 0x4ed8aa4ae3418acbn, 0x5b9cca4f7763e373n, 0x682e6ff3d6b2b8a3n,
    0x748f82ee5defb2fcn, 0x78a5636f43172f60n, 0x84c87814a1f0ab72n, 0x8cc702081a6439ecn,
    0x90befffa23631e28n, 0xa4506cebde82bde9n, 0xbef9a3f7b2c67915n, 0xc67178f2e372532bn,
    0xca273eceea26619cn, 0xd186b8c721c0c207n, 0xeada7dd6cde0eb1en, 0xf57d4f7fee6ed178n,
    0x06f067aa72176fban, 0x0a637dc5a2c898a6n, 0x113f9804bef90daen, 0x1b710b35131c471bn,
    0x28db77f523047d84n, 0x32caab7b40c72493n, 0x3c9ebe0a15c9bebcn, 0x431d67c49c100d4cn,
    0x4cc5d4becb3e42b6n, 0x597f299cfc657e2an, 0x5fcb6fab3ad6faecn, 0x6c44198c4a475817n
  ];
  const SHA512_IV = [0x6a09e667f3bcc908n, 0xbb67ae8584caa73bn, 0x3c6ef372fe94f82bn,
    0xa54ff53a5f1d36f1n, 0x510e527fade682d1n, 0x9b05688c2b3e6c1fn, 0x1f83d9abfb41bd6bn,
    0x5be0cd19137e2179n];
  const SHA384_IV = [0xcbbb9d5dc1059ed8n, 0x629a292a367cd507n, 0x9159015a3070dd17n,
    0x152fecd8f70e5939n, 0x67332667ffc00b31n, 0x8eb44a8768581511n, 0xdb0c2e0d64f98fa7n,
    0x47b5481dbefa4fa4n];

  function rotr64(value, bits){
    return ((value >> BigInt(bits)) | (value << BigInt(64 - bits))) & MASK64;
  }

  function sha512With(iv, outputBytes, value){
    const data = bytesOf(value);
    const length = data.length;
    const total = (((length + 17) + 127) >> 7) * 128;
    const padded = new Uint8Array(total);
    padded.set(data);
    padded[length] = 0x80;
    const view = new DataView(padded.buffer);
    const bits = BigInt(length) * 8n;
    view.setBigUint64(total - 16, bits >> 64n);
    view.setBigUint64(total - 8, bits & MASK64);
    const h = iv.slice();
    const w = new Array(80);
    for(let at = 0; at < total; at += 128){
      for(let i = 0; i < 16; i++) w[i] = view.getBigUint64(at + i * 8);
      for(let i = 16; i < 80; i++){
        const s0 = rotr64(w[i - 15], 1) ^ rotr64(w[i - 15], 8) ^ (w[i - 15] >> 7n);
        const s1 = rotr64(w[i - 2], 19) ^ rotr64(w[i - 2], 61) ^ (w[i - 2] >> 6n);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) & MASK64;
      }
      let [a, b, c, d, e, f, g, hh] = h;
      for(let i = 0; i < 80; i++){
        const S1 = rotr64(e, 14) ^ rotr64(e, 18) ^ rotr64(e, 41);
        const ch = (e & f) ^ (~e & MASK64 & g);
        const t1 = (hh + S1 + ch + SHA512_K[i] + w[i]) & MASK64;
        const S0 = rotr64(a, 28) ^ rotr64(a, 34) ^ rotr64(a, 39);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) & MASK64;
        hh = g; g = f; f = e; e = (d + t1) & MASK64;
        d = c; c = b; b = a; a = (t1 + t2) & MASK64;
      }
      h[0] = (h[0] + a) & MASK64; h[1] = (h[1] + b) & MASK64;
      h[2] = (h[2] + c) & MASK64; h[3] = (h[3] + d) & MASK64;
      h[4] = (h[4] + e) & MASK64; h[5] = (h[5] + f) & MASK64;
      h[6] = (h[6] + g) & MASK64; h[7] = (h[7] + hh) & MASK64;
    }
    const out = new Uint8Array(Math.min(outputBytes, 64));
    const outView = new DataView(out.buffer);
    for(let i = 0; i < out.length / 8; i++) outView.setBigUint64(i * 8, h[i]);
    return out;
  }

  function sha512(value){ return sha512With(SHA512_IV, 64, value); }
  function sha384(value){ return sha512With(SHA384_IV, 48, value); }

  /* ---------------------------------------------------------------- RC4 */

  function rc4(keyValue, dataValue){
    const key = bytesOf(keyValue);
    const data = bytesOf(dataValue).slice();
    if(!key.length) return data;
    const box = new Uint8Array(256);
    for(let i = 0; i < 256; i++) box[i] = i;
    let j = 0;
    for(let i = 0; i < 256; i++){
      j = (j + box[i] + key[i % key.length]) & 255;
      const tmp = box[i]; box[i] = box[j]; box[j] = tmp;
    }
    let a = 0; j = 0;
    for(let at = 0; at < data.length; at++){
      a = (a + 1) & 255;
      j = (j + box[a]) & 255;
      const tmp = box[a]; box[a] = box[j]; box[j] = tmp;
      data[at] ^= box[(box[a] + box[j]) & 255];
    }
    return data;
  }

  /* ---------------------------------------------------------------- AES */

  const SBOX = Uint8Array.from([
    0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,
    0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,
    0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,
    0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,
    0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,
    0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,
    0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,
    0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,
    0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,
    0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,
    0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,
    0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,
    0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,
    0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,
    0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,
    0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16
  ]);
  const INV_SBOX = new Uint8Array(256);
  for(let i = 0; i < 256; i++) INV_SBOX[SBOX[i]] = i;

  function xtime(value){ return ((value << 1) ^ (value & 0x80 ? 0x1B : 0)) & 0xFF; }

  function mul(a, b){
    let result = 0;
    while(b){
      if(b & 1) result ^= a;
      a = xtime(a);
      b >>>= 1;
    }
    return result & 0xFF;
  }

  function expandKey(keyValue){
    const key = bytesOf(keyValue);
    const nk = key.length / 4;
    if(nk !== 4 && nk !== 6 && nk !== 8) throw new Error("AES key must be 16, 24 or 32 bytes.");
    const rounds = nk + 6;
    const words = new Uint8Array((rounds + 1) * 16);
    words.set(key);
    let rcon = 1;
    for(let at = nk; at < (rounds + 1) * 4; at++){
      let temp = words.subarray((at - 1) * 4, at * 4).slice();
      if(at % nk === 0){
        temp = Uint8Array.of(SBOX[temp[1]] ^ rcon, SBOX[temp[2]], SBOX[temp[3]], SBOX[temp[0]]);
        rcon = xtime(rcon);
      } else if(nk > 6 && at % nk === 4){
        temp = Uint8Array.of(SBOX[temp[0]], SBOX[temp[1]], SBOX[temp[2]], SBOX[temp[3]]);
      }
      for(let i = 0; i < 4; i++) words[at * 4 + i] = words[(at - nk) * 4 + i] ^ temp[i];
    }
    return { words, rounds };
  }

  function addRoundKey(state, words, round){
    for(let i = 0; i < 16; i++) state[i] ^= words[round * 16 + i];
  }

  function encryptBlock(state, schedule){
    addRoundKey(state, schedule.words, 0);
    for(let round = 1; round <= schedule.rounds; round++){
      for(let i = 0; i < 16; i++) state[i] = SBOX[state[i]];
      const shift = state.slice();
      for(let row = 0; row < 4; row++){
        for(let col = 0; col < 4; col++) state[row + 4 * col] = shift[row + 4 * ((col + row) % 4)];
      }
      if(round !== schedule.rounds){
        for(let col = 0; col < 4; col++){
          const at = col * 4;
          const a = state[at], b = state[at + 1], c = state[at + 2], d = state[at + 3];
          state[at] = mul(a, 2) ^ mul(b, 3) ^ c ^ d;
          state[at + 1] = a ^ mul(b, 2) ^ mul(c, 3) ^ d;
          state[at + 2] = a ^ b ^ mul(c, 2) ^ mul(d, 3);
          state[at + 3] = mul(a, 3) ^ b ^ c ^ mul(d, 2);
        }
      }
      addRoundKey(state, schedule.words, round);
    }
    return state;
  }

  function decryptBlock(state, schedule){
    addRoundKey(state, schedule.words, schedule.rounds);
    for(let round = schedule.rounds - 1; round >= 0; round--){
      const shift = Uint8Array.from(state);
      for(let row = 0; row < 4; row++){
        for(let col = 0; col < 4; col++) state[row + 4 * ((col + row) % 4)] = shift[row + 4 * col];
      }
      for(let i = 0; i < 16; i++) state[i] = INV_SBOX[state[i]];
      addRoundKey(state, schedule.words, round);
      if(round !== 0){
        for(let col = 0; col < 4; col++){
          const at = col * 4;
          const a = state[at], b = state[at + 1], c = state[at + 2], d = state[at + 3];
          state[at] = mul(a, 14) ^ mul(b, 11) ^ mul(c, 13) ^ mul(d, 9);
          state[at + 1] = mul(a, 9) ^ mul(b, 14) ^ mul(c, 11) ^ mul(d, 13);
          state[at + 2] = mul(a, 13) ^ mul(b, 9) ^ mul(c, 14) ^ mul(d, 11);
          state[at + 3] = mul(a, 11) ^ mul(b, 13) ^ mul(c, 9) ^ mul(d, 14);
        }
      }
    }
    return state;
  }

  function aesCbcEncrypt(key, ivValue, dataValue){
    const schedule = expandKey(key);
    const data = bytesOf(dataValue);
    const iv = bytesOf(ivValue).slice(0, 16);
    const padded = (data.length % 16) ? 16 - (data.length % 16) : 0;
    const input = padded ? concat([data, new Uint8Array(padded).fill(padded)]) : data;
    const out = new Uint8Array(input.length);
    let previous = iv;
    for(let at = 0; at < input.length; at += 16){
      const block = new Uint8Array(16);
      for(let i = 0; i < 16; i++) block[i] = input[at + i] ^ previous[i];
      out.set(encryptBlock(block, schedule), at);
      previous = out.subarray(at, at + 16);
    }
    return out;
  }

  function unpad(data){
    if(!data.length) return data;
    const last = data[data.length - 1];
    if(last < 1 || last > 16 || last > data.length) return data;
    for(let i = data.length - last; i < data.length; i++) if(data[i] !== last) return data;
    return data.slice(0, data.length - last);
  }

  function aesCbcDecrypt(keyValue, dataValue, noPadding){
    const schedule = expandKey(keyValue);
    const data = bytesOf(dataValue);
    if(data.length < 32 || data.length % 16 !== 0) return new Uint8Array(0);
    const iv = data.subarray(0, 16);
    const out = new Uint8Array(data.length - 16);
    let previous = iv;
    for(let at = 16; at < data.length; at += 16){
      const block = Uint8Array.from(decryptBlock(Uint8Array.from(data.subarray(at, at + 16)), schedule));
      for(let i = 0; i < 16; i++) block[i] ^= previous[i];
      out.set(block, at - 16);
      previous = data.subarray(at, at + 16);
    }
    return noPadding ? out : unpad(out);
  }

  /* ---------------------------------------------------------- passwords */

  function padPassword(password){
    const bytes = utf8(password).slice(0, 32);
    const out = new Uint8Array(32);
    out.set(bytes);
    out.set(PAD.subarray(0, 32 - bytes.length), bytes.length);
    return out;
  }

  function hex(bytes){
    return Array.from(bytes).map(value => value.toString(16).padStart(2, "0")).join("");
  }

  function asBytes(value){
    if(value == null) return new Uint8Array(0);
    if(value && value.bytes) return bytesOf(value.bytes);
    if(value instanceof Uint8Array || ArrayBuffer.isView(value)) return bytesOf(value);
    if(Array.isArray(value)) return Uint8Array.from(value);
    if(typeof value === "string") return utf8(value);
    return new Uint8Array(0);
  }

  function asNumber(value){
    const n = Number(value);
    return isFinite(n) ? n : 0;
  }

  /* Algorithm 2 (R2-R4): the file key from a 32-byte padded password. */
  function legacyKeyFromPad(padded, encryption, id0){
    const p = asNumber(encryption.P) | 0;
    const parts = [bytesOf(padded).slice(0, 32), asBytes(encryption.O), u32le(p), id0];
    if((Number(encryption.R) || 2) >= 4 && encryption.EncryptMetadata === false){
      parts.push(Uint8Array.of(0xFF, 0xFF, 0xFF, 0xFF));
    }
    let key = md5(concat(parts));
    const revision = Number(encryption.R) || 2;
    const length = revision === 2 ? 5 : Math.max(5, Math.min(16, (Number(encryption.Length) || 40) / 8));
    key = key.slice(0, length);
    if(revision >= 3){
      for(let i = 0; i < 50; i++) key = md5(key).slice(0, length);
    }
    return key;
  }

  function legacyFileKey(password, encryption, id0){
    return legacyKeyFromPad(padPassword(password), encryption, id0);
  }

  function legacyUserMatches(key, encryption, id0, revision){
    const u = asBytes(encryption.U);
    if(u.length < 16) return false;
    let test;
    if(revision === 2){
      test = rc4(key, PAD);
    } else {
      /* Algorithm 5: hash the padding and the file id first, then scramble the
         16-byte digest with the file key and 19 derived keys. */
      test = rc4(key, md5(concat([PAD, id0])));
      for(let i = 1; i <= 19; i++) test = rc4(key.map(value => value ^ i), test);
    }
    for(let i = 0; i < 16; i++) if(test[i] !== u[i]) return false;
    return true;
  }

  function legacyOwnerKey(password, encryption){
    const revision = Number(encryption.R) || 2;
    let key = md5(padPassword(password));
    const length = revision === 2 ? 5 : Math.max(5, Math.min(16, (Number(encryption.Length) || 40) / 8));
    key = key.slice(0, length);
    if(revision >= 3) for(let i = 0; i < 50; i++) key = md5(key).slice(0, length);
    let data = asBytes(encryption.O);
    data = rc4(key, data);
    if(revision >= 3){
      for(let i = 1; i <= 19; i++) data = rc4(key.map(value => value ^ i), data);
    }
    return data;
  }

  /* Algorithm 2.A (R5) and 2.B (R6). */
  function r6Hash(password, salt, udata){
    let k = sha256(concat([utf8(password), salt, udata]));
    let round = 0;
    let last = 0;
    while(round < 64 || last > round - 32){
      const unit = concat([utf8(password), k, udata]);
      const block = new Uint8Array(unit.length * 64);
      for(let i = 0; i < 64; i++) block.set(unit, i * unit.length);
      const encrypted = aesCbcEncrypt(k.slice(0, 16), k.slice(16, 32), block);
      const selector = encrypted.subarray(0, 16).reduce((sum, value) => sum + value, 0) % 3;
      k = selector === 0 ? sha256(encrypted) : selector === 1 ? sha384(encrypted) : sha512(encrypted);
      last = encrypted[encrypted.length - 1];
      round++;
      if(round > 2000) break;
    }
    return k.slice(0, 32);
  }

  function modernHash(revision, password, salt, udata){
    if(revision === 5) return sha256(concat([utf8(password), salt, udata]));
    return r6Hash(password, salt, udata);
  }

  function matchesBytes(hash, expected){
    if(!hash || !expected || hash.length > expected.length) return false;
    for(let i = 0; i < hash.length; i++) if(hash[i] !== expected[i]) return false;
    return true;
  }

  /* R5/R6 store a validation salt and a key salt after the 32-byte hash in /U
     and /O. The user check hashes the empty user data; the owner check hashes
     the 48-byte /U entry. AES-256 unwraps /UE or /OE with a zero IV. */
  function modernKey(revision, password, encryption){
    const u = asBytes(encryption.U);
    if(matchesBytes(modernHash(revision, password, u.subarray(32, 40), new Uint8Array(0)), u.subarray(0, 32))){
      const intermediate = modernHash(revision, password, u.subarray(40, 48), new Uint8Array(0));
      const ue = asBytes(encryption.UE);
      return ue.length ? aesCbcDecrypt(intermediate, concat([new Uint8Array(16), ue]), true).slice(0, 32) : intermediate;
    }
    const o = asBytes(encryption.O);
    if(o.length >= 48 && matchesBytes(modernHash(revision, password, o.subarray(32, 40), u), o.subarray(0, 32))){
      const intermediate = modernHash(revision, password, o.subarray(40, 48), u);
      const oe = asBytes(encryption.OE);
      return oe.length ? aesCbcDecrypt(intermediate, concat([new Uint8Array(16), oe]), true).slice(0, 32) : intermediate;
    }
    return null;
  }

  /* --------------------------------------------------------------- API */

  const IDENTITY = { identity: true };

  function handler(encryption, idValue, password){
    const dict = encryption && encryption.dict ? encryption.dict : (encryption || {});
    const revision = Number(dict.R) || 2;
    const id = asBytes(idValue);
    const id0 = id.subarray(0, 16);
    const supplied = password == null ? "" : String(password);

    if(revision >= 5){
      let key = modernKey(revision, supplied, dict);
      if(!key && supplied !== "") key = modernKey(revision, "", dict);
      if(!key){
        const error = new Error("That PDF needs a password.");
        error.code = "PDF_PASSWORD";
        throw error;
      }
      return makeHandler(revision, key, dict, true);
    }

    /* Try the supplied password as the user password, then as the owner
       password (which recovers the padded user password from /O). An empty
       password is always tried: many protected files open without a prompt. */
    const candidates = [];
    candidates.push(supplied);
    if(supplied !== "") candidates.push("");
    let key = null;
    for(const candidate of candidates){
      const test = legacyFileKey(candidate, dict, id0);
      if(legacyUserMatches(test, dict, id0, revision)){ key = test; break; }
      if(!dict.O) continue;
      const recovered = legacyOwnerKey(candidate, dict);
      const ownerTest = legacyKeyFromPad(recovered, dict, id0);
      if(legacyUserMatches(ownerTest, dict, id0, revision)){ key = ownerTest; break; }
    }
    if(!key){
      const error = new Error("That PDF needs a password.");
      error.code = "PDF_PASSWORD";
      throw error;
    }
    return makeHandler(revision, key, dict, false);
  }

  function methodOf(encryption, stream, revision){
    if(revision >= 5) return "aes256";
    const filter = String(encryption[stream ? "StmF" : "StrF"] || "");
    if(filter === "Identity") return "none";
    let cfm = "";
    const cf = encryption.CF;
    if(cf && filter && cf[filter] && cf[filter].CFM && cf[filter].CFM.name){
      cfm = cf[filter].CFM.name;
    }
    if(cfm === "AESV2") return "aes128";
    if(cfm === "V2") return "rc4";
    if(Number(encryption.V) === 4 && (encryption.CF || encryption.StmF)) return "aes128";
    return "rc4";
  }

  function makeHandler(revision, fileKey, encryption, modern){
    function objectKey(num, gen, method){
      if(method === "aes256") return fileKey;
      let data = concat([fileKey, Uint8Array.of(num & 255, (num >> 8) & 255, (num >> 16) & 255,
        gen & 255, (gen >> 8) & 255)]);
      if(method === "aes128") data = concat([data, Uint8Array.of(0x73, 0x41, 0x6C, 0x54)]);
      const size = Math.min(fileKey.length + 5, 16);
      return md5(data).slice(0, size);
    }
    function decrypt(value, num, gen, stream){
      const method = methodOf(encryption, stream !== false, revision);
      if(method === "none" || !value || !value.length) return bytesOf(value);
      const key = objectKey(num || 0, gen || 0, method);
      return method === "rc4" ? rc4(key, value) : aesCbcDecrypt(key, value);
    }
    return {
      revision,
      key: fileKey,
      modern,
      decrypt,
      decryptString(value, num, gen){ return decrypt(value, num, gen, false); },
      decryptStream(value, num, gen){ return decrypt(value, num, gen, true); }
    };
  }

  const api = {
    md5, sha256, sha384, sha512, rc4,
    aesCbcEncrypt, aesCbcDecrypt,
    padPassword, handler, hex, PAD,
    revisionOf(dict){ return Number(dict && dict.R) || 2; }
  };

  if(root && root.App) root.App.pdfCrypt = api;
  if(typeof module === "object" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : null);
