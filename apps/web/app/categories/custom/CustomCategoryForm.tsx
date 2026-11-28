"use client";

import Link from "next/link";
import { useActionState, useId } from "react";
import {
  createCustomCategoryAction,
  updateCustomCategoryAction,
} from "@/app/actions/custom-categories";
import { INITIAL_FORM_STATE } from "@/lib/custom-categories";
import { FieldError, SubmitButton } from "./FormParts";

interface Props {
  mode: "create" | "edit";
  /** Required in edit mode. */
  categoryId?: string;
  initialName?: string;
  initialDescription?: string | null;
}

const DESCRIPTION_MAX = 500;

/** Create / edit form for a Custom Category's name + description (inline validation errors). */
export function CustomCategoryForm({ mode, categoryId, initialName = "", initialDescription }: Props) {
  const [state, formAction] = useActionState(
    mode === "create" ? createCustomCategoryAction : updateCustomCategoryAction,
    INITIAL_FORM_STATE,
  );
  const uid = useId();
  const nameId = `${uid}-name`;
  const descId = `${uid}-description`;
  const nameErr = `${nameId}-error`;
  const descErr = `${descId}-error`;
  const { fieldErrors } = state;

  return (
    <form action={formAction} className="cc-form" noValidate>
      {mode === "edit" && categoryId ? <input type="hidden" name="id" value={categoryId} /> : null}

      <label htmlFor={nameId} className="cat-label">
        Name
      </label>
      <input
        id={nameId}
        name="name"
        type="text"
        required
        autoComplete="off"
        placeholder="e.g. Workout routines"
        className="text-input"
        defaultValue={state.values?.name ?? initialName}
        aria-invalid={fieldErrors.name ? true : undefined}
        aria-describedby={fieldErrors.name ? nameErr : undefined}
      />
      <FieldError id={nameErr} message={fieldErrors.name} />

      <label htmlFor={descId} className="cat-label">
        Description <span className="muted">(optional)</span>
      </label>
      <textarea
        id={descId}
        name="description"
        rows={3}
        placeholder="What is this category for?"
        className="text-input cc-textarea"
        defaultValue={state.values?.description ?? initialDescription ?? ""}
        aria-invalid={fieldErrors.description ? true : undefined}
        aria-describedby={fieldErrors.description ? `${descId}-hint ${descErr}` : `${descId}-hint`}
      />
      <p id={`${descId}-hint`} className="cat-hint">
        Up to {DESCRIPTION_MAX} characters.
      </p>
      <FieldError id={descErr} message={fieldErrors.description} />

      {state.error ? (
        <p role="alert" className="alert cat-alert">
          {state.error}
        </p>
      ) : null}
      <div aria-live="polite">
        {state.saved ? <p className="cc-saved">✓ Saved.</p> : null}
      </div>

      <div className="cc-actions">
        <SubmitButton
          label={mode === "create" ? "Create Custom Category" : "Save changes"}
          pendingLabel={mode === "create" ? "Creating…" : "Saving…"}
        />
        {mode === "create" ? (
          <Link href="/categories" className="btn cc-btn">
            Cancel
          </Link>
        ) : null}
      </div>
    </form>
  );
}
