import { NextResponse } from "next/server";
import { SESSION_COOKIE_NAME } from "../../../../src/lib/auth";

export async function POST(request: Request) {
  const response = NextResponse.json({ success: true, message: "Logged out." });
  const isHttps =
    request.url.startsWith("https://") ||
    request.headers.get("x-forwarded-proto") === "https";

  // Invalidate session cookie by setting maxAge to 0
  response.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    secure: isHttps,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
    expires: new Date(0),
  });

  return response;
}
