const MASTER_KEY = 'mY2BEtChq6dmPS4byAT2Xr1NT+tet5IONT+o7Eni3Vw=';

export type StorageCryptoKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>;

async function importMasterKey(): Promise<StorageCryptoKey> {
  return await crypto.subtle.importKey(
    'raw',
    base64ToUint8Array(MASTER_KEY),
    { name: 'AES-GCM' },
    true,
    ['encrypt', 'decrypt', 'wrapKey', 'unwrapKey']
  );
}

export async function deserializeStorageCryptoKey(wrappedKey: string): Promise<StorageCryptoKey> {
  const masterKey = await importMasterKey();
  const [wrappedKeyBytes, iv] = wrappedKey.split('$').map((c) => base64ToUint8Array(c));
  return await crypto.subtle.unwrapKey(
    'raw',
    wrappedKeyBytes,
    masterKey,
    {
      name: 'AES-GCM',
      iv,
      tagLength: 128,
    },
    {
      name: 'AES-GCM',
      length: 256,
    },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function decryptStorageData(data: string, key: StorageCryptoKey): Promise<string> {
  const [encryptedBytes, iv] = data.split('$').map((c) => base64ToUint8Array(c));
  const decryptedData = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv,
      tagLength: 128,
    },
    key,
    encryptedBytes
  );
  return new TextDecoder().decode(decryptedData);
}

/** Wraps a legacy AES-256-GCM key using the legacy master key format (`<wrapped>$<iv>`). */
export async function serializeStorageCryptoKey(key: StorageCryptoKey): Promise<string> {
  const masterKey = await importMasterKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const wrapped = await crypto.subtle.wrapKey('raw', key, masterKey, {
    name: 'AES-GCM',
    iv,
    tagLength: 128,
  });
  return `${bytesToBase64(new Uint8Array(wrapped))}$${bytesToBase64(iv)}`;
}

/** Encrypts plaintext in the legacy `<ciphertext>$<iv>` AES-GCM format. */
export async function encryptStorageData(plain: string, key: StorageCryptoKey): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plain);
  const encrypted = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      tagLength: 128,
    },
    key,
    encoded
  );
  return `${bytesToBase64(new Uint8Array(encrypted))}$${bytesToBase64(iv)}`;
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}
