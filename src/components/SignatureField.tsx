"use client";

import { useId } from "react";
import { PenLine } from "lucide-react";

/** Password re-entry shown wherever a decision is signed. */
export function SignatureField({ meaning, value, onChange, error, signerName }: {
  meaning: string; value: string; onChange: (value: string) => void; error?: string | null; signerName?: string;
}) {
  const id = useId();
  return <fieldset className="signature-field">
    <legend><PenLine size={14} aria-hidden="true"/> Electronic signature</legend>
    <p>{signerName ? <>Signing as <strong>{signerName}</strong>. </> : null}Meaning: <strong>{meaning}</strong></p>
    <label htmlFor={id}>Your password</label>
    <input id={id} type="password" name="password" autoComplete="current-password" required maxLength={200} value={value}
      aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : `${id}-help`}
      onChange={(event) => onChange(event.target.value)}/>
    {error
      ? <p id={`${id}-error`} role="alert" className="signature-error">{error}</p>
      : <p id={`${id}-help`}>Your name, the time and this meaning are kept in the audit log.</p>}
  </fieldset>;
}
