// The Sales screen's day rows and a blank cash figure (review item A10): a till corrected with the cash
// sales left blank is not "cash $0.00". The row says `cashEntered: false` (only then: a row that has a
// figure, even 0, has no such key, so every other answer is exactly the old app's), the totals still
// count the blank as 0 (sums may), and the figure itself stays 0 in `cash`.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { connect, type Db } from "../src/db/client";
import * as dashboard from "../src/modules/sales-dashboard";
import { createTestDb, type TestDb } from "./helpers/db";

let testDb: TestDb;
let db: Db & { close(): Promise<void> };
let owner: Db & { close(): Promise<void> };

beforeAll(async () => {
  testDb = await createTestDb();
  db = await connect(testDb.appUrl);
  owner = await connect(testDb.ownerUrl);
});
afterAll(async () => {
  await db?.close();
  await owner?.close();
  await testDb?.drop();
});

const DAY = "2026-11-18";
beforeEach(async () => {
  for (const t of ["sales", "till_sessions", "attendance", "staff"]) await owner.query(`delete from ops.${t}`);
  await owner.query("insert into ops.staff (staff_id, name, hourly_rate, active, role) values ('S_003', 'Cleo Marsh', 18, true, 'employee'), ('S_004', 'Dara Vance', 17, true, 'employee')");
  await owner.query("insert into ops.attendance (attendance_id, staff_id, date, status) values ('A_3', 'S_003', $1, 'worked'), ('A_4', 'S_004', $1, 'worked')", [DAY]);
  for (const [id, staff, att, company] of [["CST-1", "S_003", "A_3", "cstore"], ["VAP-1", "S_004", "A_4", "vape"]]) {
    await owner.query("insert into ops.till_sessions (session_id, attendance_id, staff_id, company, date, status) values ($1,$2,$3,$4,$5,'closed')", [id, att, staff, company, DAY]);
  }
});

const rows = async () => (await dashboard.getDashboard(db, { startDate: DAY, endDate: DAY, pageSize: 50 })).rows as any[];

describe("a blank cash figure on the day rows", () => {
  it("a blank is flagged and stays 0 in cash; a figure, even 0, has no flag", async () => {
    await owner.query("insert into ops.sales (sales_id, session_id, staff_id, company, date, cash_sales, card_total_sales) values ('SL1', 'CST-1', 'S_003', 'cstore', $1, null, 300)", [DAY]);
    await owner.query("insert into ops.sales (sales_id, session_id, staff_id, company, date, cash_sales, credit_card_sales, debit_card_sales) values ('SL2', 'VAP-1', 'S_004', 'vape', $1, 0, 60, 40)", [DAY]);
    const r = await rows();
    const cstore = r.find((x) => x.company === "cstore");
    const vape = r.find((x) => x.company === "vape");
    expect(cstore).toMatchObject({ cash: 0, cashEntered: false, card: 300, total: 300 });
    expect(vape.cash).toBe(0);
    expect("cashEntered" in vape).toBe(false); // a real 0 is a figure
  });

  it("the totals count the blank as 0, and an ordinary row is exactly the old app's (no extra key)", async () => {
    await owner.query("insert into ops.sales (sales_id, session_id, staff_id, company, date, cash_sales, card_total_sales) values ('SL1', 'CST-1', 'S_003', 'cstore', $1, null, 300)", [DAY]);
    await owner.query("insert into ops.sales (sales_id, session_id, staff_id, company, date, cash_sales, credit_card_sales, debit_card_sales) values ('SL2', 'VAP-1', 'S_004', 'vape', $1, 150, 60, 40)", [DAY]);
    const d = await dashboard.getDashboard(db, { startDate: DAY, endDate: DAY, pageSize: 50 });
    expect(d.totals).toMatchObject({ cash: 150, total: 550 });
    const vape = (d.rows as any[]).find((x) => x.company === "vape");
    expect(Object.keys(vape)).toEqual(["salesId", "sessionId", "staffId", "staffName", "company", "date", "cash", "credit", "debit", "card", "misc", "cashback", "total", "miscNotes"]);
  });
});
