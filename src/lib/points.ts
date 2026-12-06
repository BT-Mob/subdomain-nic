import type { Env } from "./env";

/** Read the current balance for a user. */
export async function getBalance(db: D1Database, userId: number): Promise<number> {
  const row = await db
    .prepare("SELECT points FROM users WHERE id = ?")
    .bind(userId)
    .first<{ points: number }>();
  return row?.points ?? 0;
}

/**
 * Add points and write a ledger row. Positive delta = credit, negative = debit.
 * Returns the new balance. Throws if a debit would drop the balance below zero.
 */
export async function addPoints(
  db: D1Database,
  userId: number,
  delta: number,
  reason: string,
  refType?: string,
  refId?: number | null
): Promise<number> {
  const current = await getBalance(db, userId);
  const newBalance = current + delta;
  if (newBalance < 0) throw new Error("Insufficient points");

  await db.prepare("UPDATE users SET points = ? WHERE id = ?").bind(newBalance, userId).run();
  await db
    .prepare(
      `INSERT INTO point_transactions (user_id, delta, balance_after, reason, ref_type, ref_id)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .bind(userId, delta, newBalance, reason, refType ?? null, refId ?? null)
    .run();
  return newBalance;
}

/** Conditional debit used for purchases/renewals: only succeeds if enough balance. */
export async function debitPoints(
  db: D1Database,
  userId: number,
  amount: number,
  reason: string,
  refType?: string,
  refId?: number | null
): Promise<number> {
  if (amount <= 0) return getBalance(db, userId);
  const current = await getBalance(db, userId);
  if (current < amount) throw new Error("Insufficient points");
  const newBalance = current - amount;
  await db.prepare("UPDATE users SET points = ? WHERE id = ?").bind(newBalance, userId).run();
  await db
    .prepare(
      `INSERT INTO point_transactions (user_id, delta, balance_after, reason, ref_type, ref_id)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .bind(userId, -amount, newBalance, reason, refType ?? null, refId ?? null)
    .run();
  return newBalance;
}
