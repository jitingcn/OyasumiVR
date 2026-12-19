export interface SecretProtector {
  protect(plain: string): Promise<string>;
  unprotect(stored: string): Promise<string | null>;
}

const FALLBACK_PREFIX = 'oyasumi-nsh-v1:';

function encodeUtf8Base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function decodeUtf8Base64(encoded: string): string {
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

const defaultSecretProtector: SecretProtector = {
  async protect(plain: string): Promise<string> {
    return FALLBACK_PREFIX + encodeUtf8Base64(plain);
  },
  async unprotect(stored: string): Promise<string | null> {
    if (!stored.startsWith(FALLBACK_PREFIX)) return null;
    try {
      return decodeUtf8Base64(stored.slice(FALLBACK_PREFIX.length));
    } catch {
      return null;
    }
  },
};

let activeProtector: SecretProtector = defaultSecretProtector;

/** Registers a native secret protector (e.g. DPAPI/Keychain) or resets to the default when null. */
export function setSecretProtector(protector: SecretProtector | null): void {
  activeProtector = protector ?? defaultSecretProtector;
}

export function getSecretProtector(): SecretProtector {
  return activeProtector;
}

/**
 * Returns null only when there is nothing to protect, and throws when protecting fails, so no
 * caller writes nothing over a secret it already stored.
 */
export async function protectSecret(plain: string | null | undefined): Promise<string | null> {
  if (!plain) return null;
  return await activeProtector.protect(plain);
}

export async function protectMqttPassword(password: string): Promise<string> {
  const protectedPassword = await protectSecret(password);
  if (!protectedPassword || protectedPassword === password) {
    throw new Error("Could not protect MQTT password");
  }
  return protectedPassword;
}

/** Returns null when the stored secret cannot be read. */
export async function unprotectSecret(stored: string | null | undefined): Promise<string | null> {
  if (!stored) return null;
  try {
    return await activeProtector.unprotect(stored);
  } catch (err) {
    console.error(`[Secrets] Could not unlock a secret: ${err}`);
    return null;
  }
}
