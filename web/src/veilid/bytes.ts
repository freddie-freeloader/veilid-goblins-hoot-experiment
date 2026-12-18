export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export function base64UrlToBytes(value: string): Uint8Array {
  const padded =
    value.replaceAll("-", "+").replaceAll("_", "/") +
    "=".repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export function errorText(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  if (typeof error === "string" && error.length > 0) {
    return error;
  }
  if (typeof error === "object" && error !== null) {
    const asString = String(error);
    if (asString !== "[object Object]") {
      return asString;
    }
  }
  if (typeof error === "object" && error !== null && "kind" in error) {
    const kind: unknown = error.kind;
    const message = "message" in error ? error.message : undefined;
    if (typeof kind === "string" && typeof message === "string" && message.length > 0) {
      return `${kind}: ${message}`;
    }
    if (typeof kind === "string") {
      return kind;
    }
  }
  return "unknown error";
}
