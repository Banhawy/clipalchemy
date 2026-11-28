import { SUBSCRIBED_STATUSES, addUtcDays, prisma, startOfUtcDay } from "@clipalchemy/db";
import { requireAdmin } from "@/lib/admin-guard";
import { BarChart } from "./BarChart";
import {
  buildSeries,
  formatDate,
  formatDelta,
  formatMoney,
  statsAreStale,
  sumLast,
  type StatsRow,
} from "./admin-logic";

const SERIES_DAYS = 30;

export default async function AdminDashboardPage() {
  await requireAdmin();

  const now = new Date();
  const today = startOfUtcDay(now);
  const since = addUtcDays(today, -(SERIES_DAYS - 1));

  const [totalUsers, payingUsers, revenueAgg, latest, recent] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { subscriptionStatus: { in: [...SUBSCRIBED_STATUSES] } } }),
    prisma.dailyStats.aggregate({ _sum: { totalRevenue: true }, _count: { _all: true } }),
    prisma.dailyStats.findFirst({ orderBy: { date: "desc" } }),
    prisma.dailyStats.findMany({ where: { date: { gte: since } }, orderBy: { date: "asc" } }),
  ]);
  const sources = latest
    ? await prisma.pageViewSource.findMany({
        where: { date: latest.date },
        orderBy: { visitors: "desc" },
        take: 10,
      })
    : [];

  const rows: StatsRow[] = recent;
  const series = buildSeries(rows, today, SERIES_DAYS);
  const stale = statsAreStale(latest?.date ?? null, now);
  const totalRevenue = revenueAgg._sum.totalRevenue ?? 0;

  return (
    <>
      <h1>Dashboard</h1>
      <p className="muted">
        {latest
          ? `Daily stats last computed for ${formatDate(latest.date)} (UTC).`
          : "No daily stats have been computed yet."}
      </p>

      {stale ? (
        <div className="admin-banner is-error" role="status">
          <strong>{latest ? "Stats look stale." : "No stats yet."}</strong>{" "}
          The daily job (<code>/api/cron/daily-stats</code>) hasn&apos;t produced recent data. Check that{" "}
          <code>CRON_SECRET</code> is set on the project and the Vercel Cron job is enabled; you can backfill a day
          with <code>?date=YYYY-MM-DD</code>. User counts below are live.
        </div>
      ) : null}

      <div className="admin-cards">
        <div className="admin-card">
          <div className="admin-card-label">Total signups</div>
          <div className="admin-card-value">{totalUsers.toLocaleString("en-US")}</div>
          <div className="admin-card-sub">
            {latest ? `${formatDelta(latest.userDelta)} on ${formatDate(latest.date)}` : "live count"}
          </div>
        </div>
        <div className="admin-card">
          <div className="admin-card-label">Paying users</div>
          <div className="admin-card-value">{payingUsers.toLocaleString("en-US")}</div>
          <div className="admin-card-sub">
            {latest ? `${formatDelta(latest.paidUserDelta)} vs previous day` : "live count"}
          </div>
        </div>
        <div className="admin-card">
          <div className="admin-card-label">Total revenue</div>
          <div className="admin-card-value">{formatMoney(totalRevenue)}</div>
          <div className="admin-card-sub">
            {revenueAgg._count._all > 0
              ? `Sum of ${revenueAgg._count._all} tracked day${revenueAgg._count._all === 1 ? "" : "s"} · last 30d ${formatMoney(sumLast(series, 30, (p) => p.revenue))}`
              : "Nothing tracked yet"}
          </div>
        </div>
        <div className="admin-card">
          <div className="admin-card-label">Page views</div>
          <div className="admin-card-value">{(latest?.totalViews ?? 0).toLocaleString("en-US")}</div>
          <div className="admin-card-sub">
            {latest ? `${formatDate(latest.date)} (${latest.prevDayViewsChangePercent}% vs prev day) · ` : ""}
            7d {sumLast(series, 7, (p) => p.views).toLocaleString("en-US")} · 30d{" "}
            {sumLast(series, 30, (p) => p.views).toLocaleString("en-US")}
          </div>
        </div>
      </div>

      <h2>Last {SERIES_DAYS} days</h2>
      <div className="admin-grid-2">
        <BarChart title="Page views" series={series} pick={(p) => p.views} format={(v) => v.toLocaleString("en-US")} />
        <BarChart title="Revenue" series={series} pick={(p) => p.revenue} format={(v) => formatMoney(v)} />
        <BarChart title="New signups" series={series} pick={(p) => p.signups} format={(v) => String(v)} />
      </div>
      <details className="admin-details">
        <summary>Show as table</summary>
        <div className="admin-table-wrap" style={{ marginTop: "0.5rem" }}>
          <table className="admin-table">
            <thead>
              <tr>
                <th>Date (UTC)</th>
                <th className="admin-num">Page views</th>
                <th className="admin-num">Signups</th>
                <th className="admin-num">Revenue</th>
              </tr>
            </thead>
            <tbody>
              {[...series].reverse().map((p) => (
                <tr key={p.date}>
                  <td>{p.date}</td>
                  <td className="admin-num">{p.hasData ? p.views.toLocaleString("en-US") : "—"}</td>
                  <td className="admin-num">{p.hasData ? p.signups : "—"}</td>
                  <td className="admin-num">{p.hasData ? formatMoney(p.revenue) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>

      <h2>Top sources{latest ? ` · ${formatDate(latest.date)}` : ""}</h2>
      {sources.length > 0 ? (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Source</th>
                <th className="admin-num">Visitors</th>
              </tr>
            </thead>
            <tbody>
              {sources.map((s) => (
                <tr key={s.name}>
                  <td>{s.name}</td>
                  <td className="admin-num">{s.visitors.toLocaleString("en-US")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">No referrer data yet. Configure Plausible (see .env.example) and run the daily job.</p>
      )}
    </>
  );
}
