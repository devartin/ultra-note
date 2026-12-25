/**
 * Choosing a new password, the same everywhere (first run, Settings): type it twice, with one word on how strong it is, or let
 * Ultranote suggest five words. A suggestion is shown whole and in plain sight, so there is nothing to type twice.
 */
import { Copy } from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";
import { api } from "@/backend";
import { usePrivacy } from "@/stores/privacy";
import { Button } from "@/ui/Button";
import type { useNewPassword } from "./newPassword";
import { PasswordField } from "./PasswordField";
import { MIN_PASSWORD_CHARS } from "./strength";
import "./vault.css";

export interface NewPasswordFieldsProps {
  password: string;
  confirm: string;
  onChange: (v: { password?: string; confirm?: string }) => void;
  chosen: ReturnType<typeof useNewPassword>;
  onEnter?: () => void;
  autoFocus?: boolean;
  label?: string;
  size?: "lg" | "xl";
  /** Start with a suggestion in place, so nobody has to invent one; typing their own is one press away. */
  suggestFirst?: boolean;
}

export function NewPasswordFields({ password, confirm, onChange, chosen, onEnter, autoFocus, label = "Password", size = "xl", suggestFirst = false }: NewPasswordFieldsProps) {
  const [busy, setBusy] = useState(false);
  const [suggested, setSuggested] = useState<string | null>(null);
  // "Type my own" puts the cursor in the field it brings back.
  const [own, setOwn] = useState(false);
  const copySensitive = usePrivacy((s) => s.copySensitive);

  // Until the first suggestion is here (or could not be made) the fields wait, so nothing is swapped under the hand.
  const [waiting, setWaiting] = useState(suggestFirst);
  const suggest = async () => {
    setBusy(true);
    try {
      const { passphrase } = await api.password.generate();
      setSuggested(passphrase);
      onChange({ password: passphrase, confirm: passphrase });
    } catch {
      /* the button stays; typing a password still works */
    } finally {
      setBusy(false);
      setWaiting(false);
    }
  };
  const first = useRef(suggest);
  useEffect(() => {
    if (suggestFirst) void first.current();
  }, [suggestFirst]);

  if (waiting) return <div className="onb-suggest is-waiting" aria-busy="true" />;
  if (suggested && password === suggested)
    return (
      <div className="onb-suggest" role="status">
        <div className="onb-suggest-head">
          <span>{suggestFirst ? label : "Your new password"}</span>
          <button
            type="button"
            className="onb-link"
            onClick={() => {
              setSuggested(null);
              setOwn(true);
              onChange({ password: "", confirm: "" });
            }}
          >
            Type my own
          </button>
        </div>
        <div className="onb-suggest-box">
          <code className="onb-suggest-value" data-sensitive="">
            {/* A new line only between its words: a word cut in two would be written down wrong. */}
            {suggested.split(/(?<=[-._/ ])/).map((part, i) => (
              <Fragment key={i}>
                {i ? <wbr /> : null}
                {part}
              </Fragment>
            ))}
          </code>
          <Button size="sm" icon={Copy} onClick={() => copySensitive(suggested)}>
            Copy
          </Button>
        </div>
        <span className="onb-note">Write it down or keep it in a password manager.</span>
      </div>
    );
  return (
    <>
      <PasswordField
        inputRef={chosen.passwordRef}
        label={label}
        purpose="new"
        size={size}
        value={password}
        onChange={(v) => onChange({ password: v })}
        helper={password ? undefined : `At least ${MIN_PASSWORD_CHARS} characters and hard to guess. Three or four unrelated words work well.`}
        error={chosen.passwordError}
        onEnter={onEnter}
        // Tab goes on to typing it again; "Suggest one" is a Shift+Tab back from there. In between, the second password would go nowhere.
        onTab={() => chosen.confirmRef.current?.focus()}
        strength
        autoFocus={autoFocus || own}
        trailing={
          <Button size="xs" variant="ghost" loading={busy} onClick={() => void suggest()}>
            Suggest one
          </Button>
        }
      />
      <PasswordField label="Confirm password" purpose="new" size={size} inputRef={chosen.confirmRef} value={confirm} onChange={(v) => onChange({ confirm: v })} error={chosen.confirmError} onEnter={onEnter} />
    </>
  );
}
