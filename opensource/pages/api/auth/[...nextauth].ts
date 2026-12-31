// Self-hosted AGPL fork, 2026-12-16. Authenticate the single operator through Caddy.
import { createHash, timingSafeEqual } from "node:crypto";
import NextAuth, { type NextAuthOptions } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import prisma from "@/lib/prisma";
import { CustomUser } from "@/lib/types";

export const authOptions: NextAuthOptions = {
  pages: { signIn: "/login", error: "/login" },
  session: { strategy: "jwt" },
  providers: [
    Credentials({
      name: "Equipment",
      credentials: {},
      async authorize(_, req) {
        const email = process.env.OPERATOR_EMAIL;
        const auth = req.headers?.authorization;
        const expected = Buffer.from(process.env.INBOX_AUTH_HASH || "", "hex");
        if (!email || typeof auth !== "string" || expected.length !== 32) return null;
        const digest = createHash("sha256").update(auth).digest();
        if (!timingSafeEqual(digest, expected)) return null;
        return prisma.user.upsert({
          where: { email },
          create: { email, name: "Equipment" },
          update: {},
          select: { id: true, name: true, email: true },
        });
      },
    }),
  ],
  callbacks: {
    async session({ session, token }) {
      (session.user as CustomUser).id = token.sub!;
      return session;
    },
  },
};
export default NextAuth(authOptions);
