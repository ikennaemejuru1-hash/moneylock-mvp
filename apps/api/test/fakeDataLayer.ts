import type { AuthUser, DataLayer, Profile } from '../src/data/dataLayer.js';

export interface FakeUser {
  token: string;
  user: AuthUser;
  profile: Profile;
}

/** In-memory DataLayer for tests: no database or Supabase credentials needed. */
export class FakeDataLayer implements DataLayer {
  private readonly users = new Map<string, FakeUser>();

  addUser(
    id: string,
    options: { role?: 'user' | 'admin'; emailVerified?: boolean; fullName?: string } = {},
  ): FakeUser {
    const email = `${id}@example.com`;
    const fake: FakeUser = {
      token: `token-${id}`,
      user: { id, email, emailVerified: options.emailVerified ?? true },
      profile: {
        id,
        fullName: options.fullName ?? 'Test User',
        email,
        role: options.role ?? 'user',
        createdAt: new Date(0).toISOString(),
      },
    };
    this.users.set(fake.token, fake);
    return fake;
  }

  /** A token that verifies but has no profile row. */
  addOrphanToken(token: string): void {
    this.users.set(token, {
      token,
      user: { id: '00000000-0000-4000-8000-000000000000', email: '', emailVerified: true },
      profile: undefined as unknown as Profile,
    });
  }

  verifyAccessToken(token: string): Promise<AuthUser | null> {
    return Promise.resolve(this.users.get(token)?.user ?? null);
  }

  getProfile(userId: string): Promise<Profile | null> {
    for (const u of this.users.values()) {
      if (u.user.id === userId) return Promise.resolve(u.profile ?? null);
    }
    return Promise.resolve(null);
  }
}
