"use client";

import { useActionState, useId } from "react";
import {
  createPromptTemplateAction,
  updatePromptTemplateAction,
} from "@/app/actions/custom-categories";
import { INITIAL_FORM_STATE } from "@/lib/custom-categories";
import { FieldError, SubmitButton } from "./FormParts";

interface Props {
  categoryId: string;
  /** Present = edit that template; absent = add a new one. */
  template?: { id: string; name: string; prompt: string };
}

/** Add / edit form for one Prompt Template. */
export function TemplateForm({ categoryId, template }: Props) {
  const editing = Boolean(template);
  const [state, formAction] = useActionState(
    editing ? updatePromptTemplateAction : createPromptTemplateAction,
    INITIAL_FORM_STATE,
  );
  const uid = useId();
  const nameId = `${uid}-name`;
  const promptId = `${uid}-prompt`;
  const { fieldErrors } = state;

  return (
    <form action={formAction} className="cc-form" noValidate>
      <input type="hidden" name="categoryId" value={categoryId} />
      {template ? <input type="hidden" name="templateId" value={template.id} /> : null}

      <label htmlFor={nameId} className="cat-label">
        Template name
      </label>
      <input
        id={nameId}
        name="name"
        type="text"
        required
        autoComplete="off"
        placeholder="e.g. Summarise the workout"
        className="text-input"
        defaultValue={state.values?.name ?? template?.name ?? ""}
        aria-invalid={fieldErrors.name ? true : undefined}
        aria-describedby={fieldErrors.name ? `${nameId}-error` : undefined}
      />
      <FieldError id={`${nameId}-error`} message={fieldErrors.name} />

      <label htmlFor={promptId} className="cat-label">
        Prompt
      </label>
      <textarea
        id={promptId}
        name="prompt"
        rows={6}
        required
        placeholder="Tell the AI what to pull out of the video, and how to format it."
        className="text-input cc-textarea"
        defaultValue={state.values?.prompt ?? template?.prompt ?? ""}
        aria-invalid={fieldErrors.prompt ? true : undefined}
        aria-describedby={fieldErrors.prompt ? `${promptId}-hint ${promptId}-error` : `${promptId}-hint`}
      />
      <p id={`${promptId}-hint`} className="cat-hint">
        Up to 4000 characters. Only the prompt changes: results always use the standard custom format.
      </p>
      <FieldError id={`${promptId}-error`} message={fieldErrors.prompt} />

      {state.error ? (
        <p role="alert" className="alert cat-alert">
          {state.error}
        </p>
      ) : null}
      <div aria-live="polite">{state.saved ? <p className="cc-saved">✓ Saved.</p> : null}</div>

      <div className="cc-actions">
        <SubmitButton
          label={editing ? "Save template" : "Add Prompt Template"}
          pendingLabel={editing ? "Saving…" : "Adding…"}
        />
      </div>
    </form>
  );
}
