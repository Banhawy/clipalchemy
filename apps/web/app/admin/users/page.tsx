import Link from "next/link";
import { prisma } from "@clipalchemy/db";
import { requireAdmin } from "@/lib/admin-guard";
import {
  NOTICES,
  USERS_PAGE_SIZE,
  buildUserSearchWhere,
  formatDate,
  parseUsersQuery,
  totalPages,
  usersHref,
} from "../admin-logic";
import { adjustCreditsAction, setAdminFlagAction } from "./actions";

export const metadata = { title: "Users · Admin · ClipAlchemy" };

type SearchParams = Record<string, string | string[] | undefined>;

export default async function AdminUsersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { userId: actorId } = await requireAdmin();
  const params = await searchParams;
  const query = parseUsersQuery(params);
  const where = buildUserSearchWhere(query.q);

  const [total, users] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      skip: query.skip,
      take: query.take,
      select: {
        id: true,
        name: true,
        email: true,
        createdAt: true,
        isAdmin: true,
        credits: true,
        subscriptionPlan: true,
        subscriptionStatus: true,
      },
    }),
  ]);
  const pages = totalPages(total, USERS_PAGE_SIZE);
  const noticeKey = typeof params.notice === "string" ? params.notice : undefined;
  const notice = noticeKey ? NOTICES[noticeKey] : undefined;
  const returnTo = usersHref(query.q, query.page);

  return (
    <>
      <h1>Users</h1>
      <p className="muted">
        {total.toLocaleString("en-US")} user{total === 1 ? "" : "s"}
        {query.q ? ` matching “${query.q}”` : ""}
      </p>

      {notice ? (
        <div className={`admin-banner is-${notice.tone}`} role="status">
          {notice.text}
        </div>
      ) : null}

      <form className="admin-search" method="get" action="/admin/users">
        <input
          className="admin-input"
          type="search"
          name="q"
          defaultValue={query.q}
          placeholder="Search by email or name"
          maxLength={100}
          aria-label="Search users"
        />
        <button type="submit" className="admin-btn">
          Search
        </button>
        {query.q ? (
          <Link href="/admin/users" className="admin-btn">
            Clear
          </Link>
        ) : null}
      </form>

      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              <th>User</th>
              <th>Plan</th>
              <th>Subscription</th>
              <th className="admin-num">Credits</th>
              <th>Admin</th>
              <th>Created</th>
              <th>Manage</th>
            </tr>
          </thead>
          <tbody>
            {users.length === 0 ? (
              <tr>
                <td colSpan={7} className="muted">
                  No users found.
                </td>
              </tr>
            ) : (
              users.map((user) => (
                <tr key={user.id}>
                  <td>
                    <div>{user.name ?? "—"}</div>
                    <div className="muted" style={{ fontSize: "0.82rem" }}>
                      {user.email ?? "no email"}
                    </div>
                  </td>
                  <td>{user.subscriptionPlan ?? "Free"}</td>
                  <td>{user.subscriptionStatus ?? "—"}</td>
                  <td className="admin-num">{user.credits}</td>
                  <td>
                    <span className={user.isAdmin ? "admin-badge is-on" : "admin-badge"}>
                      {user.isAdmin ? "admin" : "no"}
                    </span>
                  </td>
                  <td>{formatDate(user.createdAt)}</td>
                  <td>
                    <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap" }}>
                      <form action={adjustCreditsAction} className="admin-inline-form">
                        <input type="hidden" name="userId" value={user.id} />
                        <input type="hidden" name="returnTo" value={returnTo} />
                        <input
                          className="admin-input is-narrow"
                          type="number"
                          name="delta"
                          step={1}
                          placeholder="±credits"
                          aria-label={`Credits to add or remove for ${user.email ?? user.id}`}
                          required
                        />
                        <button type="submit" className="admin-btn">
                          Apply
                        </button>
                      </form>
                      <form action={setAdminFlagAction} className="admin-inline-form">
                        <input type="hidden" name="userId" value={user.id} />
                        <input type="hidden" name="returnTo" value={returnTo} />
                        <input type="hidden" name="makeAdmin" value={user.isAdmin ? "false" : "true"} />
                        <button type="submit" className="admin-btn" disabled={user.isAdmin && user.id === actorId}>
                          {user.isAdmin ? "Remove admin" : "Make admin"}
                        </button>
                      </form>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="admin-pager">
        <Link
          href={usersHref(query.q, query.page - 1)}
          className="admin-btn"
          aria-disabled={query.page <= 1}
          tabIndex={query.page <= 1 ? -1 : undefined}
        >
          ← Previous
        </Link>
        <span>
          Page {query.page} of {pages}
        </span>
        <Link
          href={usersHref(query.q, query.page + 1)}
          className="admin-btn"
          aria-disabled={query.page >= pages}
          tabIndex={query.page >= pages ? -1 : undefined}
        >
          Next →
        </Link>
      </div>
    </>
  );
}
