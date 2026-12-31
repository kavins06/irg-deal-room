import { NextRequest, NextResponse } from "next/server";
import { getToken } from "next-auth/jwt";

export default async function AppMiddleware(req: NextRequest) {
  const path = req.nextUrl.pathname;
  const token = (await getToken({
    req,
    secret: process.env.NEXTAUTH_SECRET,
  })) as {
    email?: string;
    user?: {
      createdAt?: string;
    };
  };

  // if there's no token and the path isn't /login, redirect to /login
  if (!token?.email && path !== "/login") {
    return NextResponse.redirect(
      new URL(
        `/login${path !== "/" ? `?next=${encodeURIComponent(path)}` : ""}`,
        process.env.NEXT_PUBLIC_BASE_URL,
      ),
    );

    // if there's a token
  } else if (token?.email) {
    if (path === "/login" || path === "/welcome") {
      return NextResponse.redirect(new URL("/datarooms", process.env.NEXT_PUBLIC_BASE_URL));
    }
  }
}
