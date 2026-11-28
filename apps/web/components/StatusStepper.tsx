import { statusSteps } from "@/lib/analysis-view";
import type { AnalysisStatus } from "@clipalchemy/contract";

/** pending → processing → complete progress indicator (failed marks the Analyzing step). */
export function StatusStepper({ status }: { status: AnalysisStatus }) {
  return (
    <ol className="stepper" aria-label="Analysis progress">
      {statusSteps(status).map((step, i) => (
        <li
          key={step.key}
          className={`step step-${step.state}`}
          aria-current={step.state === "current" ? "step" : undefined}
        >
          <span className="step-dot" aria-hidden="true">
            {step.state === "done" ? "✓" : step.state === "failed" ? "!" : i + 1}
          </span>
          <span className="step-label">
            {step.label}
            {step.state === "failed" ? <span className="sr-only"> (failed)</span> : null}
            {step.state === "done" ? <span className="sr-only"> (done)</span> : null}
          </span>
        </li>
      ))}
    </ol>
  );
}
