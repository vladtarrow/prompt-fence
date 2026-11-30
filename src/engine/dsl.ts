/**
 * Placeholders used in rule tests and corpus files so that invisible
 * characters stay readable in the repository:
 *   {{U+XXXX}}    one code point
 *   {{tags:TEXT}} TEXT as Unicode tag characters (ASCII smuggling)
 *   {{zw:TEXT}}   TEXT as zero-width binary (U+200B = 0, U+200C = 1)
 *   {{vs:TEXT}}   TEXT's UTF-8 bytes as variation selectors
 *   {{b64:TEXT}}  base64 of TEXT's UTF-8 bytes
 */
const DSL = /\{\{(?:U\+([0-9A-Fa-f]{4,6})|(tags|zw|vs|b64):((?:(?!\}\}).)*))\}\}/gs;

const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);
// Built from code points so that the source file itself stays free of invisible characters.
const ZWSP = String.fromCharCode(0x200b);
const ZWNJ = String.fromCharCode(0x200c);

export function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function encodeTags(text: string): string {
  let out = "";
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    if (c >= 0x20 && c <= 0x7e) out += String.fromCodePoint(0xe0000 + c);
  }
  return out;
}

export function encodeZeroWidth(text: string): string {
  let out = "";
  for (const b of utf8(text)) {
    for (let i = 7; i >= 0; i--) out += (b >> i) & 1 ? ZWNJ : ZWSP;
  }
  return out;
}

export function encodeVariationSelectors(text: string): string {
  let out = "";
  for (const b of utf8(text)) out += String.fromCodePoint(b < 16 ? 0xfe00 + b : 0xe0100 + (b - 16));
  return out;
}

export function expandDsl(s: string): string {
  if (!s.includes("{{")) return s;
  return s.replace(DSL, (_m, hex: string | undefined, op: string | undefined, arg: string | undefined) => {
    if (hex) return String.fromCodePoint(parseInt(hex, 16));
    const text = arg ?? "";
    switch (op) {
      case "tags":
        return encodeTags(text);
      case "zw":
        return encodeZeroWidth(text);
      case "vs":
        return encodeVariationSelectors(text);
      case "b64":
        return toBase64(utf8(text));
      default:
        return _m;
    }
  });
}
