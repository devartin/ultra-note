/**
 * Choosing a new password (first run, Settings, the recovery key): the button is never greyed out without a reason.
 * Pressing it, or Enter, either goes on or says on the field what is wrong and moves there. The rule itself is
 * `strengthAccepted` (Rust enforces the same one).
 */
import { useEffect, useRef, useState } from "react";
import { api } from "@/backend";
import { refusalFor } from "./strength";

export const PASSWORDS_DIFFER = "The passwords don’t match";

/** Enter sends a password once: as the key goes down, not again as it comes up, and not while it is held. */
export const sendsPassword = (e: { type: string; key: string; repeat: boolean }): boolean => e.type === "keydown" && e.key === "Enter" && !e.repeat;

/** `current` is the password being replaced: the new one has to be another. */
export function useNewPassword(password: string, confirm: string, current?: string) {
  const [refused, setRefused] = useState<{ field: "password" | "confirm"; why: string } | null>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);
  useEffect(() => setRefused(null), [password, confirm]);

  /** Whether this password can be set; when it can't, the field at fault says why and takes the focus. */
  const check = async (): Promise<boolean> => {
    // Asked here, not read from the meter: the meter answers a moment after the last key, and Enter may come first.
    // If it can't be asked, Rust still refuses a weak password and says so.
    const s = await api.password.strength({ password }).catch(() => null);
    const why = current && password === current ? "That’s the password you have now. Choose another." : s ? refusalFor(s, [...password].length) : null;
    if (why) {
      setRefused({ field: "password", why });
      passwordRef.current?.focus();
      return false;
    }
    if (password !== confirm) {
      setRefused({ field: "confirm", why: PASSWORDS_DIFFER });
      confirmRef.current?.focus();
      return false;
    }
    return true;
  };

  return {
    passwordRef,
    confirmRef,
    passwordError: refused?.field === "password" ? refused.why : undefined,
    confirmError: refused?.field === "confirm" ? refused.why : confirm && confirm !== password ? PASSWORDS_DIFFER : undefined,
    check,
  };
}
