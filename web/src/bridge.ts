/** Mutable seam between the Hoot vat and the Veilid node.
 * Scheme calls the closures installed at Wasm load time; those closures
 * read this object, so the node can replace `route` and `send` later.
 */
export interface Bridge {
  route: string;
  send(route: string, payload: Uint8Array): void;
  log(source: string, text: string): void;
  onLetter(from: string, text: string): void;
}

export const bridge: Bridge = {
  route: "",
  send() {},
  log() {},
  onLetter() {},
};
