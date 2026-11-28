import type { DataLayer } from '../src/data/dataLayer.js';

/**
 * In-memory stand-in for the private Supabase Storage bucket. `upload` plays the part of the
 * browser PUTting bytes to a signed upload URL.
 */
export class FakeStorage {
  readonly objects = new Map<string, { sizeBytes: number; mimeType: string }>();
  readonly removed: string[] = [];
  readonly viewUrls: { path: string; expiresInSeconds: number }[] = [];

  upload(uploadUrl: string, sizeBytes: number, mimeType: string): void {
    const path = decodeURIComponent(new URL(uploadUrl).pathname.replace('/upload/', ''));
    this.objects.set(path, { sizeBytes, mimeType });
  }

  methods(): Pick<
    DataLayer,
    | 'createEvidenceUploadUrl'
    | 'statEvidenceObject'
    | 'removeEvidenceObject'
    | 'createEvidenceViewUrl'
  > {
    return {
      createEvidenceUploadUrl: (path) =>
        Promise.resolve(`https://storage.test/upload/${path}?token=signed`),
      statEvidenceObject: (path) => Promise.resolve(this.objects.get(path) ?? null),
      removeEvidenceObject: (path) => {
        this.objects.delete(path);
        this.removed.push(path);
        return Promise.resolve();
      },
      createEvidenceViewUrl: (path, expiresInSeconds) => {
        this.viewUrls.push({ path, expiresInSeconds });
        return Promise.resolve(
          `https://storage.test/view/${path}?expires=${String(expiresInSeconds)}&token=signed`,
        );
      },
    };
  }
}
