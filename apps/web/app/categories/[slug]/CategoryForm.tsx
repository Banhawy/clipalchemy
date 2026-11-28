"use client";

import Link from "next/link";
import { useActionState, useId, useState, type FormEvent, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import {
  startAnalysisAction,
  type StartAnalysisFormState,
} from "@/app/actions/start-analysis";
import { describeStartError } from "@/lib/analysis-view";
import { platformLabel } from "@/lib/categories";
import { checkVideoUrl } from "@/lib/url-check";

const initialState: StartAnalysisFormState = { error: null };

function SubmitButton({ signedIn, disabled }: { signedIn: boolean; disabled: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn btn-primary" disabled={pending || disabled} aria-busy={pending}>
      {pending ? "Starting your analysis…" : signedIn ? "Analyze video" : "Sign in to analyze"}
    </button>
  );
}

interface Props {
  analysisType: string;
  /** Same-origin path to return to after sign-in. */
  returnTo: string;
  signedIn: boolean;
  /** Display names of supported platforms. */
  platforms: string[];
  /** Extra hidden fields (the custom run form sends `customCategoryId`). */
  extraFields?: Record<string, string>;
  /** Extra controls rendered inside the form, above the submit button (e.g. the Prompt Template select). */
  children?: ReactNode;
  /** Disables submit (e.g. a Custom Category with no Prompt Template yet). */
  disabled?: boolean;
}

export function CategoryForm({
  analysisType,
  returnTo,
  signedIn,
  platforms,
  extraFields,
  children,
  disabled = false,
}: Props) {
  const [state, formAction] = useActionState(startAnalysisAction, initialState);
  const [clientError, setClientError] = useState<string | null>(null);
  const [detected, setDetected] = useState<string | null>(null);
  const inputId = useId();
  const hintId = `${inputId}-hint`;
  const errorId = `${inputId}-error`;

  const serverError = state.error ? describeStartError(state.code, state.error) : null;

  function validate(value: string, { quiet }: { quiet: boolean }): boolean {
    const result = checkVideoUrl(value);
    if (result.ok) {
      setClientError(null);
      setDetected(platformLabel(result.platform));
      return true;
    }
    setDetected(null);
    // While typing / on blur, stay quiet about an empty field; on submit, say so.
    setClientError(quiet && value.trim() === "" ? null : result.message);
    return false;
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    const value = String(new FormData(event.currentTarget).get("url") ?? "");
    if (!validate(value, { quiet: false })) event.preventDefault();
  }

  return (
    <form action={formAction} onSubmit={onSubmit} noValidate className="cat-form">
      <input type="hidden" name="type" value={analysisType} />
      <input type="hidden" name="returnTo" value={returnTo} />
      {Object.entries(extraFields ?? {}).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}

      <label htmlFor={inputId} className="cat-label">
        Video URL
      </label>
      <input
        id={inputId}
        name="url"
        type="url"
        inputMode="url"
        required
        autoComplete="off"
        placeholder="https://www.instagram.com/reel/…"
        className="text-input"
        aria-describedby={clientError ? `${hintId} ${errorId}` : hintId}
        aria-invalid={clientError ? true : undefined}
        onChange={(e) => {
          if (clientError || detected) validate(e.target.value, { quiet: true });
        }}
        onBlur={(e) => {
          if (e.target.value.trim() !== "") validate(e.target.value, { quiet: true });
        }}
      />
      <p id={hintId} className="cat-hint">
        Supported: {platforms.join(", ")}. The video must be public.
      </p>

      <div aria-live="polite" className="cat-live">
        {clientError ? (
          <p id={errorId} role="alert" className="alert cat-alert">
            {clientError}
          </p>
        ) : detected ? (
          <p className="cat-detected">✓ {detected} link detected</p>
        ) : null}
      </div>

      {serverError && !clientError ? (
        <div role="alert" className="alert cat-alert">
          <p>{serverError.message}</p>
          {serverError.action ? (
            <Link href={serverError.action.href} className="cat-alert-link">
              {serverError.action.label}
            </Link>
          ) : null}
        </div>
      ) : null}

      {children}

      <SubmitButton signedIn={signedIn} disabled={disabled} />
      {!signedIn ? (
        <p className="cat-hint">You&apos;ll be asked to sign in first; you&apos;ll come back here after.</p>
      ) : (
        <p className="cat-hint">Analyses usually take a minute or two.</p>
      )}
    </form>
  );
}
