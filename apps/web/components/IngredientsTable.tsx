import { ingredientRows } from "@/lib/analysis-view";
import type { AnalysisIngredientView } from "@clipalchemy/db";

/** Ingredients as a table; renders nothing when there are none (null / empty / malformed). */
export function IngredientsTable({ ingredients }: { ingredients: AnalysisIngredientView[] | null }) {
  const rows = ingredientRows(ingredients);
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby="ingredients-heading" className="result-section">
      <h2 id="ingredients-heading">Ingredients</h2>
      <div className="table-scroll">
        <table className="ingredients">
          <thead>
            <tr>
              <th scope="col">Ingredient</th>
              <th scope="col">Quantity</th>
              <th scope="col">Unit</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={`${row.name}-${i}`}>
                <th scope="row">{row.name}</th>
                <td>{row.quantity || "—"}</td>
                <td>{row.unit || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
