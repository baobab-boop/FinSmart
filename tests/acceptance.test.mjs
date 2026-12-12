import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

const base = process.env.TEST_ORIGIN || "http://127.0.0.1:4000";
const password = "acceptance-test-pass";

function client() {
  let cookie = "";
  return async (path, method = "GET", body, status = 200) => {
    const form = body instanceof FormData;
    const response = await fetch(base + "/api" + path, {
      method,
      headers: { Cookie: cookie, "X-FinSmart-Request": "1", ...(body && !form ? { "Content-Type": "application/json" } : {}) },
      body: form ? body : body ? JSON.stringify(body) : undefined,
    });
    if (response.headers.has("set-cookie")) cookie = response.headers.get("set-cookie").split(";")[0];
    const result = response.headers.get("content-type")?.includes("json") ? await response.json() : await response.text();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  };
}

const createUser = async (call) => {
  const email = randomUUID() + "@test.example";
  const info = await call("/auth/register", "POST", { email, password, repeat: password }, 201);
  await call("/me/onboarding", "POST", { displayName: "Тестовый пользователь", openingBalance: 0 }, 201);
  return { email, today: info.today };
};

test("FinSmart — функциональная приёмка с PostgreSQL", async t => {
  const a = client();
  const b = client();
  const user = await createUser(a);
  await createUser(b);
  const today = user.today;
  const month = today.slice(0, 7);
  const summary = () => a("/dashboard?month=" + month);
  const tx = (values = {}) => ({ type: "expense", categoryId: "groceries", date: today, amount: 184000, description: "Супермаркет", ...values });

  try {
    await t.test("TC18 — пустой новый аккаунт", async () => {
      const data = await summary();
      assert.deepEqual([data.income, data.expense, data.balance, data.notes.length, data.budgets.length, data.goals.length], [0, 0, 0, 0, 0, 0]);
      if (!process.env.TEST_WITH_OFFERS) assert.equal((await a("/offers")).rows.length, 0);
    });
    await t.test("TC05 — невалидная сумма, дата, категория", async () => {
      for (const values of [{ amount: 0 }, { amount: -1 }, { date: "2026-02-31" }, { categoryId: "" }]) {
        const result = await a("/transactions", "POST", tx(values), 400);
        assert.equal(result.code, "VALIDATION_ERROR");
      }
    });
    let expense;
    await t.test("TC02 и TC06 — суммы и идемпотентное сохранение", async () => {
      await a("/transactions", "POST", tx({ type: "income", categoryId: "salary", amount: 6000000 }), 201);
      const body = tx({ requestKey: randomUUID() });
      const [first, second] = await Promise.all([a("/transactions", "POST", body, 201), a("/transactions", "POST", body, 201)]);
      expense = first;
      assert.equal(first.id, second.id);
      const data = await summary();
      assert.deepEqual([data.income, data.expense, data.balance], [6000000, 184000, 5816000]);
    });
    await t.test("TC01 — изоляция списка, прямых запросов, дашборда и отчёта", async () => {
      assert.equal((await b("/transactions")).total, 0);
      assert.equal((await b("/dashboard")).expense, 0);
      assert.equal((await b("/reports?month=" + month)).expense, 0);
      await b("/transactions/" + expense.id, "GET", undefined, 404);
      await b("/transactions/" + expense.id, "PATCH", tx(), 404);
      await b("/transactions/" + expense.id, "DELETE", undefined, 404);
    });
    await t.test("TC03, TC04 — смена категории, суммы и удаление", async () => {
      await a("/transactions/" + expense.id, "PATCH", tx({ categoryId: "transport" }));
      const moved = await summary();
      assert.deepEqual([moved.categories[0].id, moved.expense, moved.balance], ["transport", 184000, 5816000]);
      await a("/transactions/" + expense.id, "PATCH", tx({ categoryId: "transport", amount: 500000 }));
      assert.equal((await a("/reports?month=" + month)).expense, 500000);
      await a("/transactions/" + expense.id, "DELETE");
      assert.equal((await summary()).expense, 0);
    });
    await t.test("TC07–TC09 — CSV, ошибки, повтор и повтор подтверждения", async () => {
      const csv = "\uFEFFdate;amount;type;category;description\n" +
        today + ';4600.00;expense;Продукты;"На продукты; с комментариями"\n' +
        "2026-02-31;10;expense;;Дата\n" + today + ";42;other;;Тип\n" + today + ";abc;expense;;Сумма\n";
      const preview = () => {
        const form = new FormData();
        form.append("file", new Blob([csv]), "example.csv");
        return a("/imports/preview", "POST", form, 201);
      };
      const first = await preview();
      assert.deepEqual([first.ready, first.invalid, first.duplicate, first.rows.length], [1, 3, 0, 4]);
      await b("/imports/confirm", "POST", { id: first.id }, 404);
      const confirm = id => a("/imports/confirm", "POST", { id }, 201);
      assert.equal((await confirm(first.id)).added, 1);
      assert.equal((await confirm(first.id)).added, 1);
      const second = await preview();
      assert.equal(second.duplicate, 1);
      assert.equal((await confirm(second.id)).added, 0);
      assert.equal((await summary()).expense, 460000);
    });
    await t.test("TC10 — пороги лимита", async () => {
      await a("/budgets", "POST", { categoryId: "groceries", amount: 500000 }, 201);
      assert.equal((await a("/budgets")).rows.find(row => row.categoryId === "groceries").percent, 92);
      await a("/transactions", "POST", tx({ amount: 50000 }), 201);
      const row = (await a("/budgets")).rows.find(row => row.categoryId === "groceries");
      assert.deepEqual([row.spent, row.status], [510000, "over"]);
    });
    await t.test("TC11 — взносы, срок и неизменный остаток", async () => {
      const deadline = new Date(today + "T00:00:00Z");
      deadline.setUTCDate(1);
      deadline.setUTCMonth(deadline.getUTCMonth() + 6);
      const goal = await a("/goals", "POST", { title: "Тестовая цель", target: 5000000, initialSaved: 2000000, deadline: deadline.toISOString().slice(0, 10) }, 201);
      assert.equal(goal.monthly, 500000);
      const before = (await summary()).balance;
      await b("/goals/" + goal.id, "GET", undefined, 404);
      await b("/goals/" + goal.id + "/contributions", "POST", { amount: 10000, date: today }, 404);
      const changed = await a("/goals/" + goal.id + "/contributions", "POST", { amount: 20000, date: today, comment: "Первый взнос" }, 201);
      assert.equal(changed.saved, 2020000);
      assert.equal(changed.contributions.length, 1);
      assert.equal((await summary()).balance, before);
    });
    await t.test("TC12 и TC13 — агрегация и отсутствие базы сравнения", async () => {
      const data = await summary();
      assert.equal(data.categories.reduce((sum, row) => sum + row.amount, 0), data.expense);
      assert.equal(data.comparison, null);
      assert.equal(data.chart.reduce((sum, row) => sum + row.expense, 0), data.expense);
      const yearly = await a("/dashboard?period=year&month=" + month);
      assert.equal(yearly.chart.length, 12);
      assert.equal(yearly.balance, data.balance);
    });
    await t.test("TC14–TC15 — четыре правила и витрина демоданных", async () => {
      const demo = client();
      await demo("/auth/demo", "POST", undefined, 201);
      try {
        const report = await demo("/reports?month=" + month);
        const dashboard = await demo("/dashboard");
        assert.ok(dashboard.notes.length <= 3);
        for (const tone of ["growth", "repeat", "goal"]) assert.ok(report.notes.some(note => note.tone === tone), tone);
        assert.ok(report.notes.some(note => ["near", "over"].includes(note.tone)));
        const catalogue = await demo("/offers?group=electronics");
        assert.ok(catalogue.rows.length && catalogue.rows.every(row => row.group === "electronics" && row.validUntil >= today && row.sourceUrl.startsWith("https://")));
      } finally { await demo("/me", "DELETE", { confirm: "УДАЛИТЬ" }); }
    });
    await t.test("TC16 — десять статей и их тексты", async () => {
      const items = await a("/articles");
      assert.equal(items.length, 10);
      for (const item of items) assert.ok((await a("/articles/" + item.slug)).sections.length >= 2);
    });
    await t.test("TC17 — экспорт только владельца и последующее удаление", async () => {
      assert.match(await a("/me/export-transactions"), /На продукты/);
      assert.doesNotMatch(await b("/me/export-transactions"), /На продукты/);
      await a("/me", "DELETE", { confirm: "УДАЛИТЬ", password });
      await a("/me", "GET", undefined, 401);
      await a("/auth/login", "POST", { email: user.email, password }, 401);
    });
  } finally {
    await a("/me", "DELETE", { confirm: "УДАЛИТЬ", password }, 401).catch(() => {});
    await b("/me", "DELETE", { confirm: "УДАЛИТЬ", password });
  }
});
