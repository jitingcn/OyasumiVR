use base64::{Engine, engine::general_purpose::STANDARD};

#[cfg(windows)]
mod platform {
    use windows::Win32::{
        Foundation::HLOCAL,
        Security::Cryptography::{
            CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
        },
    };
    use windows_core::{Owned, PCWSTR};

    fn blob(bytes: &[u8]) -> Result<CRYPT_INTEGER_BLOB, String> {
        Ok(CRYPT_INTEGER_BLOB {
            cbData: u32::try_from(bytes.len()).map_err(|_| "Secret is too large")?,
            pbData: bytes.as_ptr().cast_mut(),
        })
    }

    fn copy_output(output: CRYPT_INTEGER_BLOB) -> Vec<u8> {
        // SAFETY: `output.pbData` was allocated by `CryptProtectData`/`CryptUnprotectData` via
        // `LocalAlloc` and is owned exclusively by this wrapper until dropped.
        let allocation = unsafe { Owned::new(HLOCAL(output.pbData.cast())) };
        if output.cbData == 0 {
            drop(allocation);
            return Vec::new();
        }
        // SAFETY: `output.pbData` points to `output.cbData` readable bytes owned by `allocation`.
        let bytes = unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize) };
        let result = bytes.to_vec();
        drop(allocation);
        result
    }

    pub fn protect(secret: &[u8]) -> Result<Vec<u8>, String> {
        let input = blob(secret)?;
        let mut output = CRYPT_INTEGER_BLOB::default();
        // SAFETY: `input` borrows `secret` for the duration of the call and `output` receives
        // a newly allocated `LocalAlloc` buffer freed in `copy_output`.
        unsafe {
            CryptProtectData(
                &input,
                PCWSTR::null(),
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        }
        .map_err(|error| error.to_string())?;
        Ok(copy_output(output))
    }

    pub fn unprotect(secret: &[u8]) -> Result<Vec<u8>, String> {
        let input = blob(secret)?;
        let mut output = CRYPT_INTEGER_BLOB::default();
        // SAFETY: `input` borrows `secret` for the duration of the call and `output` receives
        // a newly allocated `LocalAlloc` buffer freed in `copy_output`.
        unsafe {
            CryptUnprotectData(
                &input,
                None,
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        }
        .map_err(|error| error.to_string())?;
        Ok(copy_output(output))
    }
}

#[cfg(not(windows))]
mod platform {
    use sha2::{Digest, Sha256};

    const MAGIC: &[u8; 8] = b"OYSEC01\0";
    const DOMAIN: &[u8] = b"co.raphii.oyasumi:secret-fallback:v1";
    const NONCE_LEN: usize = 16;
    const TAG_LEN: usize = 32;
    const HEADER_LEN: usize = MAGIC.len() + NONCE_LEN + TAG_LEN;

    fn xor_keystream(nonce: &[u8; NONCE_LEN], input: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(input.len());
        for (block_idx, chunk) in input.chunks(32).enumerate() {
            let mut hasher = Sha256::new();
            hasher.update(DOMAIN);
            hasher.update(b":enc:");
            hasher.update(nonce);
            hasher.update((block_idx as u32).to_le_bytes());
            let mask = hasher.finalize();
            for (byte, mask_byte) in chunk.iter().zip(mask.iter()) {
                out.push(byte ^ mask_byte);
            }
        }
        out
    }

    fn compute_tag(nonce: &[u8; NONCE_LEN], ciphertext: &[u8]) -> [u8; TAG_LEN] {
        let mut hasher = Sha256::new();
        hasher.update(DOMAIN);
        hasher.update(b":mac:");
        hasher.update(nonce);
        hasher.update(ciphertext);
        hasher.finalize().into()
    }

    pub fn protect(secret: &[u8]) -> Result<Vec<u8>, String> {
        let nonce: [u8; NONCE_LEN] = uuid::Uuid::new_v4().into_bytes();
        let ciphertext = xor_keystream(&nonce, secret);
        let tag = compute_tag(&nonce, &ciphertext);

        let mut envelope = Vec::with_capacity(HEADER_LEN + ciphertext.len());
        envelope.extend_from_slice(MAGIC);
        envelope.extend_from_slice(&nonce);
        envelope.extend_from_slice(&tag);
        envelope.extend_from_slice(&ciphertext);
        Ok(envelope)
    }

    pub fn unprotect(secret: &[u8]) -> Result<Vec<u8>, String> {
        if secret.len() < HEADER_LEN || !secret.starts_with(MAGIC) {
            return Err("Invalid protected secret payload".to_string());
        }
        let mut nonce = [0u8; NONCE_LEN];
        nonce.copy_from_slice(&secret[MAGIC.len()..MAGIC.len() + NONCE_LEN]);
        let stored_tag = &secret[MAGIC.len() + NONCE_LEN..HEADER_LEN];
        let ciphertext = &secret[HEADER_LEN..];

        let expected_tag = compute_tag(&nonce, ciphertext);
        let diff = stored_tag
            .iter()
            .zip(expected_tag.iter())
            .fold(0u8, |acc, (a, b)| acc | (a ^ b));
        if diff != 0 {
            return Err("Protected secret integrity check failed".to_string());
        }
        Ok(xor_keystream(&nonce, ciphertext))
    }
}

pub fn protect_secret(secret: String) -> Result<String, String> {
    Ok(STANDARD.encode(platform::protect(secret.as_bytes())?))
}

pub fn unprotect_secret(secret: String) -> Result<String, String> {
    let protected = STANDARD.decode(secret).map_err(|error| error.to_string())?;
    String::from_utf8(platform::unprotect(&protected)?).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_unicode_text() {
        let secret = "user@example.com:pässword:日本語".to_string();
        let protected = protect_secret(secret.clone()).unwrap();

        assert_ne!(protected, secret);
        assert_eq!(unprotect_secret(protected).unwrap(), secret);
        assert_eq!(
            unprotect_secret(protect_secret(String::new()).unwrap()).unwrap(),
            ""
        );
    }

    #[test]
    fn rejects_invalid_input() {
        assert!(unprotect_secret("not base64".to_string()).is_err());
        assert!(unprotect_secret(STANDARD.encode("not dpapi")).is_err());
    }

    #[test]
    fn rejects_tampered_ciphertext() {
        let protected = protect_secret("sensitive-token".to_string()).unwrap();
        let mut bytes = STANDARD.decode(protected).unwrap();
        let last = bytes.last_mut().unwrap();
        *last ^= 0x01;
        let tampered = STANDARD.encode(bytes);
        assert!(unprotect_secret(tampered).is_err());
    }
}
