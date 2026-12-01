import { useId, useState } from "react";
import { METER_HINT, passwordMeter } from "../auth/passwordMeter.ts";
import type { PasswordContext } from "../auth/passwordPolicy.ts";

type Props = {
  label: string;
  value: string;
  onChange: (next: string) => void;
  autoComplete: "current-password" | "new-password";
  error?: string;
  /** Shows the meter (TM09-135): length-based, from the same policy the server applies. */
  showStrength?: boolean;
  /** The account's name and email, so the meter can flag a password built from them. */
  context?: PasswordContext;
};

export function PasswordField({
  label,
  value,
  onChange,
  autoComplete,
  error,
  showStrength = false,
  context,
}: Props) {
  const [visible, setVisible] = useState(false);
  const id = useId();
  const errorId = `${id}-error`;
  const strengthId = `${id}-strength`;
  const strength = showStrength ? passwordMeter(value, context) : null;

  const describedBy = [error ? errorId : null, showStrength ? strengthId : null]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <div className="password-wrap">
        <input
          id={id}
          className="input"
          type={visible ? "text" : "password"}
          autoComplete={autoComplete}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy || undefined}
        />
        <button
          type="button"
          className="password-toggle"
          onClick={() => setVisible((v) => !v)}
          // Typos are the main reason sign-in fails; letting people look is
          // better practice than forcing blind entry. aria-pressed carries the
          // current state, so the button is not just an unlabelled icon.
          aria-label={visible ? "Hide password" : "Show password"}
          aria-pressed={visible}
        >
          {visible ? "Hide" : "Show"}
        </button>
      </div>

      {showStrength && (
        <div className="strength" id={strengthId} aria-live="polite">
          <div className="strength-track">
            <div
              className={`strength-fill s${strength?.score ?? 0}`}
              style={{ width: `${((strength?.score ?? 0) / 5) * 100}%` }}
            />
          </div>
          <span className="strength-label">{strength ? strength.label : METER_HINT}</span>
        </div>
      )}

      {error && (
        <p className="field-error" id={errorId} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
