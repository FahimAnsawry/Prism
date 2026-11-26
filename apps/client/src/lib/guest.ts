import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { authClient, COOKIES_BLOCKED, inOAuthFlow, runAuthAction, signInKept } from "./auth-client";
import { rememberLastSignIn } from "./last-sign-in";

/**
 * The guest account: one public account (VITE_DEMO_EMAIL and VITE_DEMO_PASSWORD, matching the
 * server's DEMO_*) that the "as guest" buttons sign in to, so visitors can look around without
 * signing up. Its sign-in ships in the build on purpose: the server keeps the account's own
 * settings locked (demo.ts) and puts its boards back every day (demo-boards.ts).
 */
const GUEST =
  import.meta.env.VITE_DEMO_EMAIL && import.meta.env.VITE_DEMO_PASSWORD
    ? {
        email: String(import.meta.env.VITE_DEMO_EMAIL),
        password: String(import.meta.env.VITE_DEMO_PASSWORD),
      }
    : undefined;

/**
 * Signs in to the guest account in one click, then opens the dashboard; while an AI editor is
 * signing in, its sign-in continues instead. `available` is false when this build has no guest
 * account. `error` is a message to show when it didn't work.
 */
export function useGuestSignIn() {
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();

  const start = async () => {
    if (!GUEST || pending) return;
    setPending(true);
    setError(undefined);
    const { email, password } = GUEST;
    let message = await runAuthAction(() => authClient.signIn.email({ email, password }));
    if (!message) {
      rememberLastSignIn("guest");
      // Better Auth's client follows the redirect back to the AI editor by itself.
      if (inOAuthFlow()) return;
      if (!(await signInKept())) message = COOKIES_BLOCKED;
    }
    if (message) {
      setError(message);
      setPending(false);
      return;
    }
    await navigate({ to: "/dashboard" });
  };

  return { available: GUEST !== undefined, pending, error, start };
}
