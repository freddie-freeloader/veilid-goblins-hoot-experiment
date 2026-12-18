import { bridge } from "../bridge";

function cryptoApi(): Crypto {
  return globalThis.crypto;
}

export function wasmImports(): Record<string, unknown> {
  return {
    uint8Array: {
      new(length: number): Uint8Array {
        return new Uint8Array(length);
      },
      fromArrayBuffer(buffer: ArrayBuffer): Uint8Array {
        return new Uint8Array(buffer);
      },
      length(array: Uint8Array): number {
        return array.length;
      },
      ref(array: Uint8Array, index: number): number {
        return array[index] ?? 0;
      },
      set(array: Uint8Array, index: number, value: number): void {
        array[index] = value;
      },
    },
    crypto: {
      digest(algorithm: string, data: Uint8Array): Promise<Uint8Array> {
        return cryptoApi()
          .subtle.digest(algorithm, data)
          .then((buffer) => new Uint8Array(buffer));
      },
      randomValues(length: number): Uint8Array {
        const bytes = new Uint8Array(length);
        cryptoApi().getRandomValues(bytes);
        return bytes;
      },
      generateEd25519KeyPair(): Promise<CryptoKeyPair> {
        return cryptoApi()
          .subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])
          .then((key) => {
            if (!("privateKey" in key)) {
              throw new Error("WebCrypto did not return an Ed25519 key pair");
            }
            return key;
          });
      },
      keyPairPrivateKey(pair: CryptoKeyPair): CryptoKey {
        return pair.privateKey;
      },
      keyPairPublicKey(pair: CryptoKeyPair): CryptoKey {
        return pair.publicKey;
      },
      exportKey(key: CryptoKey): Promise<Uint8Array> {
        return cryptoApi()
          .subtle.exportKey("raw", key)
          .then((buffer) => new Uint8Array(buffer));
      },
      importPublicKey(key: Uint8Array): Promise<CryptoKey> {
        return cryptoApi().subtle.importKey(
          "raw",
          key,
          { name: "Ed25519" },
          true,
          ["verify"],
        );
      },
      signEd25519(data: Uint8Array, privateKey: CryptoKey): Promise<Uint8Array> {
        return cryptoApi()
          .subtle.sign({ name: "Ed25519" }, privateKey, data)
          .then((buffer) => new Uint8Array(buffer));
      },
      verifyEd25519(
        signature: Uint8Array,
        data: Uint8Array,
        publicKey: CryptoKey,
      ): Promise<boolean> {
        return cryptoApi().subtle.verify(
          { name: "Ed25519" },
          publicKey,
          signature,
          data,
        );
      },
    },
    rosemary: {
      log(source: string, text: string): void {
        bridge.log(source, text);
      },
      onLetter(from: string, text: string): void {
        bridge.onLetter(from, text);
      },
    },
    veilid: {
      ourRoute(): string {
        return bridge.route;
      },
      send(route: string, payload: Uint8Array): void {
        bridge.send(route, payload);
      },
    },
  };
}
