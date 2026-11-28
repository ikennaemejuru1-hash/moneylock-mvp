/**
 * Builds obviously fake Supabase-shaped keys at runtime for tests.
 * Keys are assembled from fragments so that no key-shaped literal is ever committed,
 * which keeps the repository secret scanner meaningful.
 */
function base64url(value: string): string {
  return btoa(value).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fakeJwtKey(role: string): string {
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64url(JSON.stringify({ iss: 'fake-for-tests', role }));
  return `${header}.${payload}.fake-signature`;
}

export function fakeNewFormatKey(kind: 'publishable' | 'secret'): string {
  return ['sb', kind, 'FAKE0FOR0TESTS0ONLY0000000000'].join('_');
}
