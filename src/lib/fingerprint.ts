import FingerprintJS from '@fingerprintjs/fingerprintjs';

let cachedFingerprint: string | null = null;
let fpPromise: Promise<string> | null = null;

export async function getDeviceFingerprintId(): Promise<string> {
  if (cachedFingerprint) return cachedFingerprint;
  if (!fpPromise) {
    fpPromise = (async () => {
      const fp = await FingerprintJS.load();
      const result = await fp.get();
      cachedFingerprint = result.visitorId;
      return result.visitorId;
    })();
  }
  return fpPromise;
}
