// node --test tests/checkout-success.test.mjs (Node 24). No Stripe or DB connection.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { runInNewContext } from "node:vm";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const route = stripTypeScriptTypes(read("app/api/checkout/success/route.ts"))
  .replace(/^import .*$/gm, "")
  .replace("export async function POST", "async function POST");
const paid = {
  mode: "payment",
  status: "complete",
  payment_status: "paid",
  client_reference_id: "A",
  metadata: { bookId: "X" },
};

function fixture() {
  const sessions = new Map([["one", paid]]);
  const rows = [];
  const locks = new Map();
  const db = {
    fail: false,
    async $transaction(run, options) {
      assert.equal(options.isolationLevel, "ReadCommitted");
      let release;
      try {
        return await run({
          async $queryRaw(sql, id) {
            assert.match(sql.join("?"), /FROM "User" WHERE "id" = \? FOR UPDATE/);
            const previous = locks.get(id);
            locks.set(id, new Promise((resolve) => { release = resolve; }));
            await previous;
            return id === "missing" ? [] : [{ id }];
          },
          purchase: {
            async findFirst({ where }) {
              return rows.find((r) => r.userId === where.userId && r.bookId === where.bookId);
            },
            async create({ data }) {
              if (db.fail) throw new Error("DB offline");
              const row = { id: String(rows.length + 1), ...data };
              rows.push(row);
              return row;
            },
          },
        });
      } finally {
        release?.();
      }
    },
  };
  class Stripe {
    checkout = { sessions: { async retrieve(id) {
      if (!sessions.has(id)) throw new Error("Stripe offline");
      return sessions.get(id);
    } } };
  }
  const post = runInNewContext(route + "\nPOST", {
    process: { env: {} }, Stripe, prisma: db, NextResponse: Response,
  });
  return { db, sessions, rows, send: (sessionId) => post({ json: async () => ({ sessionId }) }) };
}

test("concurrent confirmations and retries return the same purchase even before migration", async () => {
  const { rows, sessions, send } = fixture();
  sessions.set("two", { ...paid });
  const results = await Promise.all(["one", "one", "two"].map(send));
  results.push(await send("one"));
  assert.equal(rows.length, 1);
  for (const response of results) {
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).purchase, { id: "1", userId: "A", bookId: "X" });
  }
});

test("different users and different books still produce independent purchases", async () => {
  const { rows, sessions, send } = fixture();
  sessions.set("two", { ...paid, client_reference_id: "B" });
  sessions.set("three", { ...paid, metadata: { bookId: "Y" } });
  const results = await Promise.all(["one", "two", "three"].map(send));
  assert.ok(results.every((r) => r.ok));
  assert.deepEqual(rows.map((r) => r.userId + r.bookId).sort(), ["AX", "AY", "BX"]);
});

test("only complete paid purchases with both identifiers can grant a book", async () => {
  const { rows, sessions, send } = fixture();
  for (const id of [null, 12, "", "  "]) {
    assert.equal((await send(id)).status, 400);
  }
  for (const [fields, status] of [
    [{ payment_status: "unpaid" }, 409],
    [{ payment_status: "no_payment_required" }, 409],
    [{ status: "open" }, 409],
    [{ status: "expired" }, 409],
    [{ mode: "setup" }, 409],
    [{ metadata: null }, 422],
    [{ metadata: { bookId: " " } }, 422],
    [{ client_reference_id: null }, 422],
    [{ client_reference_id: "missing" }, 422],
  ]) {
    sessions.set("invalid", { ...paid, ...fields });
    assert.equal((await send("invalid")).status, status);
  }
  assert.equal(rows.length, 0);
});

test("failed lookup and failed insert can be retried", async () => {
  const { db, rows, send } = fixture();
  assert.equal((await send("offline")).status, 502);
  db.fail = true;
  assert.equal((await send("one")).status, 503);
  assert.equal(rows.length, 0);
  db.fail = false;
  assert.equal((await send("one")).status, 200);
  assert.equal(rows.length, 1);
});

test("the migration refuses duplicates without deleting history and enforces the pair", () => {
  const sql = read("prisma/migrations/20270101000000_unique_book_purchase/migration.sql");
  for (const duplicate of [true, false]) {
    const db = new DatabaseSync(":memory:");
    try {
      db.exec('CREATE TABLE "Purchase" ("userId" TEXT NOT NULL, "bookId" TEXT NOT NULL)');
      const insert = db.prepare('INSERT INTO "Purchase" VALUES (?, ?)');
      insert.run("A", "X");
      if (duplicate) {
        insert.run("A", "X");
        assert.throws(() => db.exec(sql), /UNIQUE/);
        assert.equal(db.prepare('SELECT count(*) AS n FROM "Purchase"').get().n, 2);
      } else {
        db.exec(sql);
        insert.run("B", "X");
        insert.run("A", "Y");
        assert.throws(() => insert.run("A", "X"), /UNIQUE/);
      }
    } finally {
      db.close();
    }
  }
});
