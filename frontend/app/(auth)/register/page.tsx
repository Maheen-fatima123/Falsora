"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AlertCircle, Loader2, Eye, EyeOff, CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";

const API = "http://localhost:4000/api/auth";

async function post(path: string, body: unknown) {
  const res = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

export default function RegisterPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [emailTaken, setEmailTaken] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setEmailTaken(false);

    if (password !== confirmPassword) {
      setError("Passwords do not match");
      return;
    }
    if (password.length < 6) {
      setError("Password must be at least 6 characters");
      return;
    }

    setIsLoading(true);
    try {
      // Public Verification Mode — always creates a User account
      const { res, data } = await post("/register", { name, email, password, roleName: "User" });
      if (!res.ok || !data.success) {
        if (data.code === "EMAIL_TAKEN") setEmailTaken(true);
        throw new Error(data.error || "Registration failed");
      }

      // Auto-login after signup
      const login = await post("/login", { email, password });
      if (!login.res.ok || !login.data.success) {
        router.push("/login?registered=1");
        return;
      }
      if (login.data.user) {
        localStorage.setItem("falsora_user", JSON.stringify(login.data.user));
      }
      document.cookie = "auth_session=true; path=/; max-age=86400";
      router.push("/dashboard/user");
    } catch (err: any) {
      setError(err.message || "Failed to create account");
    } finally {
      setIsLoading(false);
    }
  };

  const errorBox = error && (
    <div className="p-3 text-sm text-destructive bg-destructive/10 border border-destructive/30 rounded-md flex items-start gap-2">
      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
      <span>
        {error}
        {emailTaken && (
          <>
            {" "}
            <Link href="/login" className="font-medium underline">
              Log in instead
            </Link>
          </>
        )}
      </span>
    </div>
  );

  return (
    <div className="flex w-full flex-col gap-6">
      <Card className="w-full rounded-3xl border-0 bg-card/90 shadow-[0_30px_80px_-40px] shadow-primary/40 ring-1 ring-border backdrop-blur [--card-spacing:--spacing(7)]">
            <CardHeader className="space-y-1">
              <CardTitle className="font-heading text-3xl font-medium tracking-tight">Create a public account</CardTitle>
              <CardDescription>
                Public Verification Mode — upload suspicious images and get
                explainable analysis. Organizational roles (Reviewer / Admin) are provisioned
                by an administrator.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleRegister} className="space-y-4">
                {errorBox}

                <div className="space-y-2">
                  <Label htmlFor="name">Full name</Label>
                  <Input
                    id="name"
                    placeholder="Your name"
                    required
                    maxLength={100}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="h-11 rounded-xl bg-background/60"
                    disabled={isLoading}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="email">Email</Label>
                  <Input
                    id="email"
                    type="email"
                    placeholder="you@gmail.com"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="h-11 rounded-xl bg-background/60"
                    disabled={isLoading}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="password">Password</Label>
                  <div className="relative">
                    <Input
                      id="password"
                      type={showPassword ? "text" : "password"}
                      required
                      minLength={6}
                      maxLength={128}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="h-11 rounded-xl bg-background/60 pr-10"
                      disabled={isLoading}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      disabled={isLoading}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="confirm">Confirm password</Label>
                  <Input
                    id="confirm"
                    type={showPassword ? "text" : "password"}
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="h-11 rounded-xl bg-background/60"
                    disabled={isLoading}
                  />
                </div>

                <ul className="text-xs text-muted-foreground space-y-1.5 pt-1">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 mt-0.5 shrink-0" />
                    Check images circulating online for manipulation signs
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 mt-0.5 shrink-0" />
                    See only your own submissions and reports
                  </li>
                </ul>

                <Button type="submit" className="mt-2 h-11 w-full rounded-xl text-base font-medium shadow-[0_12px_30px_-12px] shadow-primary/70" disabled={isLoading}>
                  {isLoading ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Creating account…
                    </>
                  ) : (
                    "Sign up for Public Verification"
                  )}
                </Button>
              </form>
            </CardContent>
        <CardFooter className="flex justify-center text-sm text-muted-foreground">
          Already have an account?{" "}
          <Link href="/login" className="ml-1 text-primary font-medium hover:underline">
            Sign in
          </Link>
        </CardFooter>
      </Card>
    </div>
  );
}
