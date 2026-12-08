/**
 * Two small steps every Google dialog shares, so none of them can end in a raw error or a dead end:
 *
 * - `PasswordStep`: on an encrypted workspace, connecting Google (or allowing it one more permission) is a
 *   confirm-it's-you action (SPEC §9.10; Rust answers REAUTH_REQUIRED). The dialog asks for the password inline, so it
 *   works wherever it is mounted (Settings has a global re-auth prompt; the Import dialog and Export menus don't).
 * - `SignInLinkBox`: when no browser opens for the Google sign-in, Rust reports the link instead (`signInLinkOf`), and
 *   the person copies it into a browser themselves; the sign-in then finishes by itself.
 */
import { Copy, ExternalLink } from "lucide-react";
import { useState } from "react";
import { errorMessage, hasCode } from "@/backend";
import { useVault } from "@/stores/vault";
import { Button } from "@/ui/Button";
import { SecretField } from "@/ui/SecretField";
import { openExternal } from "./useGoogle";

/** Whether connecting Google needs the password first: an encrypted workspace outside its 5-minute re-auth window. */
export function needsPassword(): boolean {
  const v = useVault.getState();
  return !!v.status?.encrypted && !v.reauthValid();
}

/** Confirms the password; resolves with the words to show when it didn't work, else `null`. */
export async function confirmPassword(password: string): Promise<string | null> {
  try {
    await useVault.getState().reauth(password);
    return null;
  } catch (e) {
    if (hasCode(e, "BAD_PASSWORD")) return "That password isn’t right.";
    return errorMessage(e) || "That didn’t work. Try again.";
  }
}

export function PasswordStep({ value, onChange, onEnter, error }: { value: string; onChange: (v: string) => void; onEnter: () => void; error?: string }) {
  return (
    <div className="flex flex-col gap-3" data-google-password="">
      <p className="text-body-sm text-secondary">Your workspace is encrypted, so connecting a service needs your password. You won’t be asked again for five minutes.</p>
      <SecretField
        label="Password"
        value={value}
        onChange={(e) => onChange(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onEnter();
        }}
        error={error}
        autoFocus
      />
    </div>
  );
}

/** The sign-in link to open by hand when no browser opened. */
export function SignInLinkBox({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      // Without clipboard access the link stays selectable in the field below.
      document.querySelector<HTMLInputElement>("[data-google-signin-link] input")?.select();
    }
  };
  return (
    <div className="flex flex-col gap-3" data-google-signin-link="">
      <div className="min-w-0">
        <p className="text-body font-medium text-primary">Your browser didn’t open</p>
        <p className="text-body-sm text-secondary">Copy this link into your web browser and sign in to Google there. Ultranote finishes connecting by itself when you’re done.</p>
      </div>
      <input className="ig-signin-link" readOnly value={url} aria-label="Google sign-in link" onFocus={(e) => e.currentTarget.select()} spellCheck={false} />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" icon={Copy} onClick={() => void copy()}>
          {copied ? "Copied" : "Copy link"}
        </Button>
        <Button size="sm" variant="ghost" iconRight={ExternalLink} onClick={() => openExternal(url)}>
          Try opening it again
        </Button>
      </div>
    </div>
  );
}
