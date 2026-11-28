import { z } from 'zod';

export const meResponseSchema = z.object({
  id: z.uuid(),
  fullName: z.string(),
  email: z.string(),
  role: z.enum(['user', 'admin']),
  emailVerified: z.boolean(),
});

export type MeResponse = z.infer<typeof meResponseSchema>;
