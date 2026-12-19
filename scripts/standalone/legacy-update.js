export const legacyGist = '16ed38d8ccd9282675d04478f887f76f';
export const legacyFilename = 'oyasumi_update_manifest.json';

export function legacyFiles(version) {
  const stem = `OyasumiVR_${version}_x64-setup`;
  return { installer: `${stem}.exe`, bundle: `${stem}.nsis.zip` };
}

export function legacyManifest(version, notes, baseUrl, signatures) {
  const { installer, bundle } = legacyFiles(version);
  const platform = (file) => {
    const signature = signatures.get(file);
    if (!signature) throw new Error(`Missing Tauri signature for ${file}`);
    return { signature, url: `${baseUrl}/${file}` };
  };
  return {
    version,
    notes,
    pub_date: new Date().toISOString(),
    platforms: {
      'windows-x86_64': platform(bundle),
      'windows-x86_64-nsis': platform(installer),
    },
  };
}
