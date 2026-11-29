/** base64url helpers on web-standard APIs only, so the same code runs in Deno (Edge Functions) and Node (tests). */

export function b64urlEncode(bytes            )         {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function b64urlDecode(text        )                          {
  const padded = text.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function utf8(text        )                          {
  return encoder.encode(text)                           ;
}

export function fromUtf8(bytes            )         {
  return decoder.decode(bytes);
}

export function b64urlJson(value         )         {
  return b64urlEncode(utf8(JSON.stringify(value)));
}
