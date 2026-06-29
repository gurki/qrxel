const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export function generateUlid(date = new Date()) {
  const time = encodeTime(date.getTime(), 10);
  return `${time}${encodeRandom(16)}`;
}

export function isUlid(value) {
  return typeof value === "string" && /^[0-9A-HJKMNP-TV-Z]{26}$/.test(value);
}

function encodeTime(time, length) {
  let value = Math.max(0, Math.floor(Number(time) || 0));
  let encoded = "";
  for (let i = 0; i < length; i += 1) {
    encoded = alphabet[value % 32] + encoded;
    value = Math.floor(value / 32);
  }
  return encoded;
}

function encodeRandom(length) {
  const bytes = randomBytes(length);
  let encoded = "";
  for (const byte of bytes) encoded += alphabet[byte & 31];
  return encoded;
}

function randomBytes(length) {
  if (globalThis.crypto?.getRandomValues) {
    return globalThis.crypto.getRandomValues(new Uint8Array(length));
  }
  return Uint8Array.from({ length }, () => Math.floor(Math.random() * 256));
}
