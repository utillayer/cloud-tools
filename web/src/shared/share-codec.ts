// Encodes a tool's form state into the URL fragment (the part after #) and back.
// Browsers never send the fragment to the server, so a shared link keeps the
// "nothing you paste leaves your browser" promise: the data travels only inside
// the link itself.
//
// Fragment shape: #<part>=<payload>
//   payload "z…": deflate-raw compressed JSON, base64url
//   payload "j…": plain JSON, base64url (browsers without CompressionStream)

export type FieldValue = string | boolean;

export interface ShareState {
  /** Form controls by name or id, only those that differ from the page default. */
  f: Record<string, FieldValue>;
  /** Tool-specific state the plain fields can't hold (added rows, selected tab). */
  x?: unknown;
}

/** Longest fragment we try to read. Well above any real policy, well below a hostile one. */
export const MAX_PAYLOAD_CHARS = 400_000;
/** Largest decompressed JSON we accept, so a small link can't inflate into a huge one. */
export const MAX_JSON_BYTES = 1_000_000;

const PART = /^[a-z][a-z0-9-]{0,31}$/;

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new Error("not base64url");
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const canCompress = (): boolean => typeof CompressionStream === "function" && typeof DecompressionStream === "function";

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream, limit: number): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  void writer.write(bytes as Uint8Array<ArrayBuffer>).catch(() => undefined);
  void writer.close().catch(() => undefined);
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      throw new Error("too large");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** Builds the fragment (without the leading #) for one part of a tool. */
export async function encodeShare(part: string, state: ShareState): Promise<string> {
  if (!PART.test(part)) throw new Error(`bad part name: ${part}`);
  const json = new TextEncoder().encode(JSON.stringify(state));
  if (canCompress()) {
    const packed = await pipe(json, new CompressionStream("deflate-raw"), Infinity);
    return `${part}=z${toBase64Url(packed)}`;
  }
  return `${part}=j${toBase64Url(json)}`;
}

/** Splits a fragment into part name and payload, or null when it isn't a shared link. */
export function splitShare(hash: string): { part: string; payload: string } | null {
  const m = /^#?([a-z][a-z0-9-]{0,31})=([zj][A-Za-z0-9_-]*)$/.exec(hash);
  if (!m) return null;
  return { part: m[1]!, payload: m[2]! };
}

/** Reads a payload back into a state. Throws on anything malformed, oversized or of the wrong shape. */
export async function decodeShare(payload: string): Promise<ShareState> {
  if (payload.length > MAX_PAYLOAD_CHARS) throw new Error("too large");
  const kind = payload[0];
  const bytes = fromBase64Url(payload.slice(1));
  let json: Uint8Array;
  if (kind === "z") {
    if (!canCompress()) throw new Error("this browser can't read compressed links");
    json = await pipe(bytes, new DecompressionStream("deflate-raw"), MAX_JSON_BYTES);
  } else if (kind === "j") {
    if (bytes.length > MAX_JSON_BYTES) throw new Error("too large");
    json = bytes;
  } else throw new Error("unknown format");
  const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(json));
  return validate(parsed);
}

function validate(value: unknown): ShareState {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("not an object");
  const { f, x } = value as { f?: unknown; x?: unknown };
  if (!f || typeof f !== "object" || Array.isArray(f)) throw new Error("no fields");
  const fields: Record<string, FieldValue> = {};
  for (const [k, v] of Object.entries(f)) {
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(k)) continue;
    if (typeof v === "string" || typeof v === "boolean") fields[k] = v;
  }
  return x === undefined ? { f: fields } : { f: fields, x };
}
