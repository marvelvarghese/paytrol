import type { SqlExecutor } from "../d1/executor.js";

// SplitEco sign-in links (cookpool-on-spliteco SX-3, migration 640). One row
// per Cookpool user, keyed on the SplitEco id token's `sub`. The access and
// refresh tokens are stored as ciphertext envelopes only: identity-worker
// encrypts them (AES-256-GCM, SPLITECO_TOKEN_KEY) before they reach here.

export interface SplitecoLink {
  userId: string;
  splitecoSub: string;
  accessTokenEnc: string;
  refreshTokenEnc: string | null;
  accessExpiresAt: Date;
  scope: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface UpsertSplitecoLinkInput {
  userId: string;
  splitecoSub: string;
  accessTokenEnc: string;
  refreshTokenEnc: string | null;
  accessExpiresAt: Date;
  scope: string;
  now: Date;
}

export interface SplitecoLinksRepository {
  getBySub(sub: string): Promise<SplitecoLink | null>;
  getByUserId(userId: string): Promise<SplitecoLink | null>;
  /** Insert the link, or replace its tokens when the user already has one. */
  upsert(input: UpsertSplitecoLinkInput): Promise<SplitecoLink>;
  /**
   * Store rotated tokens, only while the row still holds `previousAccessEnc`:
   * of two racing refreshes one wins; the loser gets false and re-reads.
   */
  rotate(
    userId: string,
    previousAccessEnc: string,
    next: { accessTokenEnc: string; refreshTokenEnc: string | null; accessExpiresAt: Date; scope: string; now: Date },
  ): Promise<boolean>;
  /** Forget the tokens (SplitEco disconnected Cookpool) and end every session of the user. */
  disconnect(userId: string, now: Date): Promise<void>;
  /**
   * Who is who (SX-4): the (user, sub) pairs for any of these user ids or
   * subs, in one read per 90 ids. Tokens are not read.
   */
  pairs(query: { userIds?: readonly string[]; subs?: readonly string[] }): Promise<Array<{ userId: string; splitecoSub: string }>>;
}

type Row = Record<string, unknown>;

const COLUMNS =
  "user_id, spliteco_sub, access_token_enc, refresh_token_enc, access_expires_at, scope, created_at, updated_at";

function mapLink(row: Row): SplitecoLink {
  return {
    userId: String(row.user_id),
    splitecoSub: String(row.spliteco_sub),
    accessTokenEnc: String(row.access_token_enc),
    refreshTokenEnc: row.refresh_token_enc ? String(row.refresh_token_enc) : null,
    accessExpiresAt: new Date(String(row.access_expires_at)),
    scope: String(row.scope ?? ""),
    createdAt: new Date(String(row.created_at)),
    updatedAt: new Date(String(row.updated_at)),
  };
}

export function createSplitecoLinksRepository(executor: SqlExecutor): SplitecoLinksRepository {
  return {
    async getBySub(sub) {
      const r = await executor.execute<Row>(`SELECT ${COLUMNS} FROM identity_spliteco_links WHERE spliteco_sub = $1`, [sub]);
      return r.rows[0] ? mapLink(r.rows[0]) : null;
    },

    async getByUserId(userId) {
      const r = await executor.execute<Row>(`SELECT ${COLUMNS} FROM identity_spliteco_links WHERE user_id = $1`, [userId]);
      return r.rows[0] ? mapLink(r.rows[0]) : null;
    },

    async upsert(input) {
      const at = input.now.toISOString();
      const r = await executor.execute<Row>(
        `INSERT INTO identity_spliteco_links
           (user_id, spliteco_sub, access_token_enc, refresh_token_enc, access_expires_at, scope, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
         ON CONFLICT (user_id) DO UPDATE SET
           access_token_enc = excluded.access_token_enc,
           refresh_token_enc = excluded.refresh_token_enc,
           access_expires_at = excluded.access_expires_at,
           scope = excluded.scope,
           updated_at = excluded.updated_at
         WHERE identity_spliteco_links.spliteco_sub = excluded.spliteco_sub
         RETURNING ${COLUMNS}`,
        [
          input.userId,
          input.splitecoSub,
          input.accessTokenEnc,
          input.refreshTokenEnc,
          input.accessExpiresAt.toISOString(),
          input.scope,
          at,
        ],
      );
      const row = r.rows[0];
      if (!row) throw new Error("identity: the user is linked to another SplitEco account");
      return mapLink(row);
    },

    async rotate(userId, previousAccessEnc, next) {
      const r = await executor.execute<Row>(
        `UPDATE identity_spliteco_links
         SET access_token_enc = $3, refresh_token_enc = $4, access_expires_at = $5, scope = $6, updated_at = $7
         WHERE user_id = $1 AND access_token_enc = $2
         RETURNING user_id`,
        [
          userId,
          previousAccessEnc,
          next.accessTokenEnc,
          next.refreshTokenEnc,
          next.accessExpiresAt.toISOString(),
          next.scope,
          next.now.toISOString(),
        ],
      );
      return r.rowCount > 0;
    },

    async disconnect(userId, now) {
      const at = now.toISOString();
      await executor.execute(
        `UPDATE identity_spliteco_links
         SET access_token_enc = '', refresh_token_enc = NULL, access_expires_at = $2, updated_at = $2
         WHERE user_id = $1`,
        [userId, at],
      );
      await executor.execute(`UPDATE identity_sessions SET revoked_at = $2 WHERE user_id = $1 AND revoked_at IS NULL`, [userId, at]);
    },

    async pairs(query) {
      const out = new Map<string, { userId: string; splitecoSub: string }>();
      const read = async (column: "user_id" | "spliteco_sub", values: readonly string[]) => {
        const unique = [...new Set(values)];
        for (let i = 0; i < unique.length; i += 90) {
          const chunk = unique.slice(i, i + 90);
          const r = await executor.execute<Row>(
            `SELECT user_id, spliteco_sub FROM identity_spliteco_links WHERE ${column} IN (${chunk.map((_, k) => `$${k + 1}`).join(", ")})`,
            chunk,
          );
          for (const row of r.rows) out.set(String(row.user_id), { userId: String(row.user_id), splitecoSub: String(row.spliteco_sub) });
        }
      };
      if (query.userIds?.length) await read("user_id", query.userIds);
      if (query.subs?.length) await read("spliteco_sub", query.subs);
      return [...out.values()];
    },
  };
}
