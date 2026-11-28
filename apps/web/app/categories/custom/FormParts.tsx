"use client";

import { useFormStatus } from "react-dom";

/** Submit button with a pending state (must render inside the `<form>` it submits). */
export function SubmitButton({
  label,
  pendingLabel,
  variant = "primary",
  disabled = false,
}: {
  label: string;
  pendingLabel: string;
  variant?: "primary" | "plain" | "danger";
  disabled?: boolean;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      className={`btn cc-btn${variant === "primary" ? " btn-primary" : variant === "danger" ? " cc-btn-danger" : ""}`}
      disabled={pending || disabled}
      aria-busy={pending}
    >
      {pending ? pendingLabel : label}
    </button>
  );
}

/** Inline field error, linked to its input via `id` + `aria-describedby`. */
export function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="cc-field-error" role="alert">
      {message}
    </p>
  );
}
