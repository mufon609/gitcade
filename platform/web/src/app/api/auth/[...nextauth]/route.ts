import { NextRequest, NextResponse } from "next/server";
import NextAuth from "next-auth";
import { authOptions, signInFailedUrl } from "@/lib/auth";

const handler = NextAuth(authOptions);

/** NextAuth ends a failed sign-in on a bare page of its own, a dead end. Send the visitor back instead. */
export function GET(req: NextRequest, context: { params: { nextauth: string[] } }) {
  const [page] = context.params.nextauth;
  if (!context.params.nextauth[1] && (page === "error" || page === "signin")) {
    const cookie = req.cookies.get("__Secure-next-auth.callback-url") ?? req.cookies.get("next-auth.callback-url");
    return NextResponse.redirect(signInFailedUrl(cookie?.value));
  }
  return handler(req, context);
}

export { handler as POST };
