import { z } from "zod";

export type ReviewRole = "agent" | "manager" | "admin";

export interface ReviewActor {
  readonly id: string;
  readonly role: ReviewRole;
  readonly displayName: string;
}

export interface ReviewAuthenticator {
  authenticate(accessToken: string): Promise<ReviewActor>;
}

export type ReviewAuthErrorCategory = "unauthorized" | "forbidden" | "auth_unavailable";

export class ReviewAuthError extends Error {
  constructor(readonly category: ReviewAuthErrorCategory) {
    super(category);
    this.name = "ReviewAuthError";
  }
}

export interface ReviewAuthPublicClient {
  readonly auth: {
    getUser(accessToken: string): Promise<unknown>;
  };
}

export type ReviewAuthLogger = (event: Readonly<{
  event: "n5_review_auth_failed";
  category: ReviewAuthErrorCategory;
}>) => void;

const profileSchema = z.object({
  id: z.uuid(),
  display_name: z.string().min(1).max(100),
  role: z.enum(["agent", "manager", "admin"]),
  status: z.literal("active"),
}).strict();

function userId(response: unknown): string | undefined {
  if (response === null || typeof response !== "object") return undefined;
  const record = response as { data?: { user?: { id?: unknown } | null }; error?: unknown };
  if (record.error || !record.data?.user) return undefined;
  const parsed = z.uuid().safeParse(record.data.user.id);
  return parsed.success ? parsed.data : undefined;
}

export function createSupabaseReviewAuthenticator(options: {
  readonly publicClient: ReviewAuthPublicClient;
  readonly profileReader: (accessToken: string, userId: string) => Promise<unknown>;
  readonly logger?: ReviewAuthLogger;
}): ReviewAuthenticator {
  const fail = (category: ReviewAuthErrorCategory): never => {
    options.logger?.(Object.freeze({ event: "n5_review_auth_failed", category }));
    throw new ReviewAuthError(category);
  };

  return Object.freeze({
    async authenticate(accessToken: string): Promise<ReviewActor> {
      if (!accessToken || accessToken.trim() !== accessToken ||
          accessToken.length > 4_096 || /\p{C}/u.test(accessToken)) {
        return fail("unauthorized");
      }

      let authResponse: unknown;
      try {
        authResponse = await options.publicClient.auth.getUser(accessToken);
      } catch {
        return fail("auth_unavailable");
      }
      const id = userId(authResponse);
      if (!id) return fail("unauthorized");

      let profileValue: unknown;
      try {
        profileValue = await options.profileReader(accessToken, id);
      } catch {
        return fail("auth_unavailable");
      }
      const profile = profileSchema.safeParse(profileValue);
      if (!profile.success || profile.data.id !== id) return fail("forbidden");

      return Object.freeze({
        id,
        role: profile.data.role,
        displayName: profile.data.display_name,
      });
    },
  });
}
