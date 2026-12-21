"use client";

import { useState, useEffect, useRef, Suspense } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { loginErrorMessage, signupOutcome } from "@/lib/signup-flow";
import { safeNextPath } from "@/lib/safe-next";
import { HEARD_OPTIONS, heardMetadata, isAiSource } from "@/lib/heard";
import { ArrowRight } from "lucide-react";

export function LoginForm({ initialMode = "login", urlError = null, next = null }: { initialMode?: "login" | "signup"; urlError?: string | null; next?: string | null }) {
  // Where to go after signing in. Only a path on this site; a connected app's approval page uses it.
  const afterSignIn = safeNextPath(next);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(urlError === "auth" ? "That sign-in link expired or could not be verified. Request a new one." : null);
  const [canReset, setCanReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [mode, setMode] = useState<"login" | "signup">(initialMode);
  const [rememberMe, setRememberMe] = useState(true);
  const [heardFrom, setHeardFrom] = useState("");
  const [aiPrompt, setAiPrompt] = useState("");
  const emailRef = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const supabase = createClient();

  // Redirect to dashboard if already logged in
  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session) router.replace(afterSignIn);
    });
  }, [supabase, router, afterSignIn]);

  const handleGoogleSignIn = async () => {
    if (!supabase) {
      router.push("/dashboard");
      return;
    }
    // Don't clear onboarding state — Supabase is source of truth
    sessionStorage.setItem('hostfi_tab_alive', '1');
    // Apply remember-me preference for Google sign-in too
    if (!rememberMe) {
      localStorage.setItem('hostfi_session_only', 'true');
    } else {
      localStorage.removeItem('hostfi_session_only');
    }
    setGoogleLoading(true);
    setError(null);

    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/auth/callback${next ? `?next=${encodeURIComponent(afterSignIn)}` : ""}`,
      },
    });

    if (error) {
      setError(error.message);
      setGoogleLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) {
      router.push("/dashboard");
      return;
    }
    setLoading(true);
    setError(null);
    setNotice(null);
    setCanReset(false);

    // Store remember-me preference before sign in
    if (mode === "login" && !rememberMe) {
      localStorage.setItem('hostfi_session_only', 'true');
    } else {
      localStorage.removeItem('hostfi_session_only');
    }

    if (mode === "login") {
      const result = await supabase.auth.signInWithPassword({ email, password });
      if (result.error) {
        setError(loginErrorMessage(result.error.message));
        setCanReset(true);
        setLoading(false);
        return;
      }
      sessionStorage.setItem("hostfi_tab_alive", "1");
      router.push(afterSignIn);
      return;
    }

    const result = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: `${window.location.origin}/auth/callback${next ? `?next=${encodeURIComponent(afterSignIn)}` : ""}`,
        // Optional "How did you hear about HostFi?" answer (src/lib/heard.ts).
        data: heardMetadata(heardFrom, aiPrompt),
      },
    });
    const outcome = signupOutcome({
      errorMessage: result.error?.message,
      identities: result.data.user?.identities,
      hasSession: Boolean(result.data.session),
      hasUser: Boolean(result.data.user),
    });

    if (outcome.kind === "error") {
      setError(outcome.message);
      setLoading(false);
      return;
    }
    if (outcome.kind === "already-registered") {
      setNotice("An account with this email already exists. Sign in with its password, or send a reset link.");
      setCanReset(true);
      setLoading(false);
      return;
    }
    if (outcome.kind === "confirm-email") {
      setNotice("Check your email and open the confirmation link, then sign in. The account is not active until you do.");
      setLoading(false);
      return;
    }

    const accessToken = result.data.session?.access_token;
    const userId = result.data.user?.id;
    if (accessToken && userId) {
      fetch("/api/email/onboarding", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ type: "welcome", userId }),
      }).catch(() => {});
    }
    sessionStorage.setItem("hostfi_tab_alive", "1");
    router.push(afterSignIn);
  };

  const handleForgotPassword = () => {
    if (!email.trim()) {
      setNotice(null);
      setError("Enter your email, then choose Forgot password? again.");
      emailRef.current?.focus();
      return;
    }
    void sendReset();
  };

  const sendReset = async () => {
    if (!supabase) return;
    if (!email) {
      setError("Enter the email address first.");
      return;
    }
    setResetting(true);
    setError(null);
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/auth/callback?next=/reset-password`,
    });
    setResetting(false);
    if (resetError) {
      setError(resetError.message);
      return;
    }
    setNotice("If that email can receive mail from us, a password reset link is on its way.");
    setCanReset(false);
  };

  return (
    <div className="min-h-screen flex items-center justify-center px-4 bg-white">
      <div className="w-full max-w-sm">
        {/* Logo */}
        <div className="text-center mb-10">
          <Link href="/" className="inline-flex items-center gap-2.5">
            <Image src="/logo.svg" alt="" width={40} height={40} />
            <span className="text-2xl font-bold tracking-tight text-gray-900">HostFi</span>
          </Link>
        </div>

        <div className="space-y-6">
          <div className="text-center">
            <h1 className="text-2xl font-bold tracking-tight text-gray-900">
              {mode === "login" ? "Welcome back" : "Create your account"}
            </h1>
            <p className="text-sm text-gray-500 mt-2">
              {mode === "login" ? "Sign in to manage your properties" : "Start tracking your property expenses — it's free"}
            </p>
          </div>

          {/* Google Sign In */}
          <button
            onClick={handleGoogleSignIn}
            disabled={googleLoading}
            className="w-full py-3.5 bg-white text-gray-700 font-medium rounded-xl border border-gray-200 hover:bg-gray-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-3 text-sm"
          >
            <svg className="w-5 h-5" viewBox="0 0 24 24">
              <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" fill="#4285F4"/>
              <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
              <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
              <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
            </svg>
            {googleLoading ? "Signing in..." : "Continue with Google"}
          </button>

          {/* Divider */}
          <div className="flex items-center gap-4">
            <div className="flex-1 h-px bg-gray-200"></div>
            <span className="text-xs font-medium text-gray-500 uppercase tracking-wide">Or continue with email</span>
            <div className="flex-1 h-px bg-gray-200"></div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="login-email" className="block text-sm font-medium text-gray-700 mb-2">Email</label>
              <input
                id="login-email"
                ref={emailRef}
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 text-sm transition-all placeholder:text-gray-400"
                placeholder="you@example.com"
                required
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-2">
                <label htmlFor="login-password" className="block text-sm font-medium text-gray-700">Password</label>
                {mode === "login" && (
                  <button
                    type="button"
                    onClick={handleForgotPassword}
                    disabled={loading || resetting}
                    className="text-sm font-medium text-teal-700 hover:text-teal-800 disabled:opacity-50"
                  >
                    {resetting ? "Sending..." : "Forgot password?"}
                  </button>
                )}
              </div>
              <input
                id="login-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 text-sm transition-all placeholder:text-gray-400"
                placeholder="••••••••"
                required
              />
            </div>
            {mode === "signup" && (
              <div>
                <label htmlFor="heard-from" className="block text-sm font-medium text-gray-700 mb-2">How did you hear about HostFi? (optional)</label>
                <select
                  id="heard-from"
                  value={heardFrom}
                  onChange={(e) => setHeardFrom(e.target.value)}
                  className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 text-sm transition-all"
                >
                  <option value="">Choose one</option>
                  {HEARD_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </div>
            )}
            {mode === "signup" && isAiSource(heardFrom) && (
              <div>
                <label htmlFor="ai-prompt" className="block text-sm font-medium text-gray-700 mb-2">What did you ask it? (optional, roughly is fine)</label>
                <input
                  id="ai-prompt"
                  type="text"
                  maxLength={500}
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 text-sm transition-all placeholder:text-gray-400"
                  placeholder="e.g. best bookkeeping app for Airbnb hosts"
                />
              </div>
            )}
            {mode === "login" && (
              <div className="flex items-center gap-2">
                <input
                  id="remember-me"
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="w-4 h-4 rounded border-gray-300 text-teal-500 focus:ring-teal-500/20"
                />
                <label htmlFor="remember-me" className="text-sm text-gray-500">Keep me logged in</label>
              </div>
            )}
            {notice && (
              <div role="status" className="bg-teal-50 border border-teal-100 rounded-xl p-3 text-sm text-teal-800">
                {notice}
              </div>
            )}
            {error && (
              <div role="alert" className="bg-rose-50 border border-rose-100 rounded-xl p-3 text-sm text-rose-600">
                {error}
              </div>
            )}
            {canReset && (
              <button type="button" onClick={sendReset} disabled={loading || resetting} className="w-full text-sm font-medium text-teal-700 hover:text-teal-800 disabled:opacity-50">
                {resetting ? "Sending reset link..." : "Email me a password reset link"}
              </button>
            )}
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3.5 bg-teal-500 text-white font-semibold rounded-xl hover:bg-teal-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed text-sm flex items-center justify-center gap-2"
            >
              {loading ? (mode === "login" ? "Signing in..." : "Creating account...") : mode === "login" ? "Sign in" : "Create account"}
              {!loading && <ArrowRight className="w-4 h-4" />}
            </button>
          </form>

          <p className="text-center text-sm text-gray-500">
            {mode === "login" ? "Don't have an account? " : "Already have an account? "}
            <button onClick={() => setMode(mode === "login" ? "signup" : "login")} className="text-teal-600 hover:text-teal-700 font-medium transition-colors">
              {mode === "login" ? "Sign up free" : "Sign in"}
            </button>
          </p>
        </div>

        {/* Footer */}
        <p className="text-center text-xs text-gray-500 mt-10 flex items-center justify-center gap-4">
          <Link href="/" className="min-h-11 inline-flex items-center hover:text-gray-600">Home</Link>
          <Link href="/privacy" className="min-h-11 inline-flex items-center hover:text-gray-600">Privacy</Link>
          <Link href="/terms" className="min-h-11 inline-flex items-center hover:text-gray-600">Terms</Link>
        </p>
      </div>
    </div>
  );
}

function LoginFromQuery() {
  const params = useSearchParams();
  return <LoginForm initialMode={params.get("mode") === "signup" ? "signup" : "login"} urlError={params.get("error")} next={params.get("next")} />;
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginFromQuery />
    </Suspense>
  );
}
