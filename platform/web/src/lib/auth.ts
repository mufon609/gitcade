// GitHub OAuth via NextAuth (v4) with the Prisma adapter + database sessions.
//
// AUTH SCOPES ARE EXPLICIT AND LOAD-BEARING:
//   read:user user:email public_repo
// `public_repo` is REQUIRED NOW even though forks and remix commits are what use
// it — NextAuth's identity-only default would 403 there and force a painful
// re-consent of every user. We do NOT request admin:repo_hook — webhooks are
// app-owned (Locked Decision). The GitHub access token is stored by the adapter
// on the Account row so the app can act as the user.
import type { NextAuthOptions } from "next-auth";
import GitHubProvider from "next-auth/providers/github";
import { PrismaAdapter } from "@next-auth/prisma-adapter";
import { prisma } from "./prisma";
import { env } from "./env";

export const GITHUB_SCOPES = "read:user user:email public_repo";

/** After sign-in, return to this site or to the front end, and nowhere else. */
function returnTo(url: string, baseUrl: string): string {
  if (!URL.canParse(url, baseUrl)) return baseUrl;
  const target = new URL(url, baseUrl);
  return [new URL(baseUrl).origin, env.frontendOrigin].includes(target.origin) ? target.href : baseUrl;
}

/** Where a sign-in that failed or was cancelled ends: back where it began, saying so in the address. */
export function signInFailedUrl(beganAt: string | undefined): string {
  const url = new URL(returnTo(beganAt ?? env.frontendOrigin, env.nextAuthUrl));
  url.searchParams.set("signin", "failed");
  return url.href;
}

export const authOptions: NextAuthOptions = {
  adapter: PrismaAdapter(prisma),
  secret: env.nextAuthSecret,
  session: { strategy: "database" },
  providers: [
    GitHubProvider({
      clientId: env.githubOAuthId,
      clientSecret: env.githubOAuthSecret,
      authorization: { params: { scope: GITHUB_SCOPES } },
      // Capture the GitHub login so {slug}--{username} fork slugs can be built.
      profile(profile) {
        return {
          id: String(profile.id),
          name: profile.name ?? profile.login,
          email: profile.email,
          image: profile.avatar_url,
          githubLogin: profile.login,
        } as { id: string; name: string | null; email: string | null; image: string | null; githubLogin: string };
      },
    }),
  ],
  callbacks: {
    redirect: ({ url, baseUrl }) => returnTo(url, baseUrl),
    // Database sessions: expose the user id (and github login) to the app.
    async session({ session, user }) {
      if (session.user) {
        (session.user as { id?: string }).id = user.id;
        (session.user as { githubLogin?: string | null }).githubLogin = (
          user as { githubLogin?: string | null }
        ).githubLogin;
      }
      return session;
    },
  },
};

/** Read the stored GitHub OAuth access token for a user (used by repo ops).
 *  Returns null if the user has no linked GitHub account. */
export async function getUserGitHubToken(userId: string): Promise<string | null> {
  const account = await prisma.account.findFirst({
    where: { userId, provider: "github" },
    select: { access_token: true },
  });
  return account?.access_token ?? null;
}
