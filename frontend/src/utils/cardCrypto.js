// Magnit tasmali bank kartasini (MSR Track 1/2) xavfsiz o'qish va bir tomonlama hashga aylantirish.
// Xom karta raqami (PAN), egasining ismi va amal qilish muddati hech qayerda saqlanmaydi.

const CARD_DOMAIN_SALT = 'ecode-pos-card-v1:';

/**
 * MSR Track 1 (%BPAN^NAME^...), Track 2 (;PAN=...) yoki 12–19 raqamli matndan
 * faqat karta raqamini ajratib oladi. Boshqa ma'lumotlar e'tiborsiz qoldiriladi.
 */
export function extractPan(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  const track1 = trimmed.match(/%[Bb](\d{12,19})\^/);
  if (track1) return track1[1];
  const track2 = trimmed.match(/;(\d{12,19})=/);
  if (track2) return track2[1];
  const digitsOnly = trimmed.replace(/[\s-]+/g, '');
  if (/^\d{12,19}$/.test(digitsOnly)) return digitsOnly;
  return '';
}

export function looksLikeMsrTrack(raw) {
  if (!raw || typeof raw !== 'string') return false;
  return /%[Bb]\d{12,19}\^/.test(raw) || /;\d{12,19}=/.test(raw);
}

// Pure-JS SHA-256 (crypto.subtle mavjud bo'lmagan HTTP LAN muhiti uchun zaxira)
function _sha256Sync(ascii) {
  const rightRotate = (v, a) => (v >>> a) | (v << (32 - a));
  const mathPow = Math.pow;
  const maxWord = mathPow(2, 32);
  let result = '';
  const words = [];
  const asciiBitLength = ascii.length * 8;
  const hash = [];
  const k = [];
  let primeCounter = 0;
  const isComposite = {};
  for (let candidate = 2; primeCounter < 64; candidate++) {
    if (!isComposite[candidate]) {
      for (let i = 0; i < 313; i += candidate) isComposite[i] = candidate;
      hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
      k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
    }
  }
  ascii += '\x80';
  while ((ascii.length % 64) - 56) ascii += '\x00';
  for (let i = 0; i < ascii.length; i++) {
    const j = ascii.charCodeAt(i);
    words[i >> 2] |= j << (((3 - i) % 4) * 8);
  }
  words[words.length] = (asciiBitLength / maxWord) | 0;
  words[words.length] = asciiBitLength;
  for (let j = 0; j < words.length;) {
    const w = words.slice(j, (j += 16));
    const oldHash = hash.slice(0);
    for (let i = 0; i < 64; i++) {
      const w15 = w[i - 15], w2 = w[i - 2];
      const a = hash[0], e = hash[4];
      const temp1 =
        hash[7] +
        (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) +
        ((e & hash[5]) ^ (~e & hash[6])) +
        k[i] +
        (w[i] =
          i < 16
            ? w[i]
            : (w[i - 16] +
                (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) +
                w[i - 7] +
                (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))) |
              0);
      const temp2 =
        (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) +
        ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
      hash.unshift((temp1 + temp2) | 0);
      hash[4] = (hash[4] + temp1) | 0;
      hash.pop();
    }
    for (let i = 0; i < 8; i++) hash[i] = (hash[i] + oldHash[i]) | 0;
  }
  for (let i = 0; i < 8; i++) {
    for (let j = 3; j + 1; j--) {
      const b = (hash[i] >> (j * 8)) & 255;
      result += (b < 16 ? '0' : '') + b.toString(16);
    }
  }
  return result;
}

export async function sha256Hex(text) {
  if (typeof window !== 'undefined' && window.crypto?.subtle) {
    const buf = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return _sha256Sync(text);
}

/**
 * Xom MSR matnidan { card_token, last4 } tayyorlaydi. Karta raqami saqlanmaydi.
 */
export async function buildCardTokenPayload(rawSwipe) {
  const pan = extractPan(rawSwipe);
  if (!pan) return null;
  const last4 = pan.slice(-4);
  const card_token = await sha256Hex(CARD_DOMAIN_SALT + pan);
  return { card_token, last4 };
}
