"use client";

import { useId, useState } from "react";
import { SubmitButton } from "./FormParts";

interface Props {
  /** Server action receiving the hidden fields as FormData. */
  action: (formData: FormData) => void | Promise<void>;
  fields: Record<string, string>;
  /** Button that opens the confirm step, e.g. "Delete category". */
  triggerLabel: string;
  /** What gets deleted and what that means, shown in the confirm step. */
  warning: string;
  confirmLabel: string;
}

/**
 * Two-step delete without `window.confirm`: the first button only reveals the confirm
 * step; the destructive form is a separate second button (with Cancel).
 */
export function ConfirmDelete({ action, fields, triggerLabel, warning, confirmLabel }: Props) {
  const [confirming, setConfirming] = useState(false);
  const warningId = useId();

  if (!confirming) {
    return (
      <button type="button" className="btn cc-btn cc-btn-danger-outline" onClick={() => setConfirming(true)}>
        {triggerLabel}
      </button>
    );
  }

  return (
    <form action={action} className="cc-confirm" role="group" aria-describedby={warningId}>
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <p id={warningId} className="cc-confirm-text" role="alert">
        {warning}
      </p>
      <div className="cc-actions">
        <SubmitButton label={confirmLabel} pendingLabel="Deleting…" variant="danger" />
        <button type="button" className="btn cc-btn" onClick={() => setConfirming(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
