"use client";
import { signIn } from "next-auth/react";
import { Button } from "@/components/ui/button";

export default function Login() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-slate-50">
      <div className="w-full max-w-sm rounded-xl border bg-white p-8 shadow-sm">
        <p className="text-sm font-semibold text-slate-500">Papermark</p>
        <h1 className="mb-6 mt-2 text-2xl font-semibold">Equipment data room</h1>
        <Button className="w-full" onClick={() => signIn("credentials", { callbackUrl: "/datarooms" })}>
          Open data rooms
        </Button>
      </div>
      <a className="text-sm text-slate-600 underline" href="/source.tar.gz">Download source code · AGPLv3</a>
    </div>
  );
}
