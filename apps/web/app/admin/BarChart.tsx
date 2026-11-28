import { scaleBars, type SeriesPoint } from "./admin-logic";

/** CSS-only bar chart (no chart library). Bars have a title tooltip; a table is the accessible fallback. */
export function BarChart({
  title,
  series,
  pick,
  format,
}: {
  title: string;
  series: SeriesPoint[];
  pick: (point: SeriesPoint) => number;
  format: (value: number) => string;
}) {
  const heights = scaleBars(series.map(pick));
  const first = series[0]?.date;
  const last = series[series.length - 1]?.date;
  return (
    <figure style={{ margin: 0 }}>
      <figcaption className="admin-card-label" style={{ marginBottom: "0.4rem" }}>
        {title}
      </figcaption>
      <div className="admin-chart" role="img" aria-label={`${title}, ${first ?? ""} to ${last ?? ""}`}>
        {series.map((point, i) => (
          <div
            key={point.date}
            className={point.hasData ? "admin-bar" : "admin-bar is-empty"}
            style={point.hasData ? { height: `${heights[i]}%` } : undefined}
            title={`${point.date}: ${point.hasData ? format(pick(point)) : "no data"}`}
          />
        ))}
      </div>
      <div className="admin-chart-axis">
        <span>{first}</span>
        <span>{last}</span>
      </div>
    </figure>
  );
}
