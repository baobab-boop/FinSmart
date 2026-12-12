import { Injectable } from "@nestjs/common";
import { BudgetVersion, Transaction } from "@prisma/client";
import { Db } from "./db";
import { newest } from "./ledger";
import { categories, category, currentMonth, day, goalView, groupExpenses, invalid, iso, missing,
  money, monthStart, normalized, rubles, shiftMonth, text, today, viewTransaction } from "./rules";

const contributions = { orderBy: [{ date: "desc" as const }, { createdAt: "desc" as const }, { id: "desc" as const }] };
const sum = (rows: Transaction[], type: "income" | "expense") => rows.reduce((total, row) => total + (row.type === type ? row.amount : 0), 0);
const between = (rows: Transaction[], from: Date, until: Date) => rows.filter(row => row.date >= from && row.date < until);

function budgetsFor(versions: BudgetVersion[], rows: Transaction[]) {
  const saved = new Map(versions.map(version => [version.categoryId, version.amount]));
  const totals = new Map(groupExpenses(rows).map(row => [row.id, row.amount]));
  return categories.filter(item => item.type === "expense").map(item => {
    const spent = totals.get(item.id) || 0;
    const limit = saved.get(item.id) ?? null;
    const percent = limit ? Math.floor(spent / limit * 100) : 0;
    return { categoryId: item.id, name: item.name, spent, limit, percent,
      status: percent >= 100 ? "over" : percent >= 80 ? "near" : "normal" };
  });
}

type Note = { id: string; title: string; body: string; action?: string; href?: string; tone: string };

function recommendations(budgets: ReturnType<typeof budgetsFor>, current: Transaction[], previous: Transaction[],
  history: Transaction[], endMonth: string, nearest?: ReturnType<typeof goalView>) {
  const notes: Note[] = [];
  for (const status of ["over", "near"]) {
    for (const item of budgets.filter(item => item.limit && item.status === status)) {
      notes.push({ id: "limit-" + item.categoryId, title: status === "over" ? "Лимит превышен" : "Вы близки к лимиту",
        body: `${item.name}: ${rubles(item.spent)} из ${rubles(item.limit!)} (${item.percent}%).`,
        action: "Посмотреть лимит", href: "/limits?category=" + item.categoryId, tone: status });
    }
  }
  const previousByCategory = new Map(groupExpenses(previous).map(item => [item.id, item.amount]));
  for (const item of groupExpenses(current)) {
    const before = previousByCategory.get(item.id);
    if (!before || item.amount <= before) continue;
    const percent = Math.round((item.amount - before) / before * 100);
    if (percent) notes.push({ id: "growth-" + item.id, title: "Расходы выросли",
      body: `${item.name}: ${rubles(item.amount)} против ${rubles(before)} за сопоставимый период (+${percent}%).`,
      action: "Установить лимит", href: "/limits?category=" + item.id, tone: "growth" });
  }
  const start = monthStart(endMonth);
  const repeats = new Map<string, Transaction[]>();
  for (const row of between(history, shiftMonth(start, -2), shiftMonth(start, 1))) {
    if (row.type !== "expense" || !row.description) continue;
    const key = normalized(row.description);
    const list = repeats.get(key) || [];
    list.push(row);
    repeats.set(key, list);
  }
  const priorMonths = [-1, -2].map(offset => iso(shiftMonth(start, offset)).slice(0, 7));
  for (const [key, rows] of repeats) {
    const entry = rows.find(row => iso(row.date).startsWith(endMonth) && priorMonths.every(month =>
      rows.some(candidate => iso(candidate.date).startsWith(month) && Math.abs(candidate.amount - row.amount) * 10 <= row.amount)));
    if (entry) notes.push({ id: "repeat-" + key, title: "Возможный регулярный платёж",
      body: `${entry.description} — около ${rubles(entry.amount)} три месяца подряд. Проверьте, нужен ли он.`, tone: "repeat" });
  }
  if (nearest) notes.push({ id: "goal-" + nearest.id, title: "План пополнения цели",
    body: `Для цели «${nearest.title}» откладывайте по ${rubles(nearest.monthly)} в месяц.`,
    action: "Открыть цель", href: "/goals/" + nearest.id, tone: "goal" });
  return notes;
}

@Injectable()
export class Finance {
  constructor(private readonly db: Db) {}

  private versions(userId: string, month: string) {
    return this.db.budgetVersion.findMany({
      where: { userId, month: { lte: month } }, orderBy: [{ categoryId: "asc" }, { month: "desc" }], distinct: ["categoryId"],
    });
  }

  async budgets(userId: string) {
    const month = currentMonth();
    const start = monthStart(month);
    const [versions, rows] = await Promise.all([this.versions(userId, month),
      this.db.transaction.findMany({ where: { userId, date: { gte: start, lt: shiftMonth(start, 1) } } })]);
    return { month, rows: budgetsFor(versions, rows) };
  }

  async saveBudget(userId: string, categoryId: unknown, value: unknown) {
    const item = category(categoryId, "expense");
    const month = currentMonth();
    const amount = value === null ? null : money(value);
    await this.db.budgetVersion.upsert({
      where: { userId_categoryId_month: { userId, categoryId: item.id, month } },
      create: { userId, categoryId: item.id, month, amount }, update: { amount },
    });
    return this.budgets(userId);
  }

  private readGoals(userId: string) {
    return this.db.goal.findMany({ where: { userId }, include: { contributions }, orderBy: [{ deadline: "asc" }, { id: "asc" }] });
  }

  async goals(userId: string) {
    return (await this.readGoals(userId)).map(goal => goalView(goal));
  }

  async goal(userId: string, id: string) {
    const goal = await this.db.goal.findUnique({ where: { id, userId }, include: { contributions } });
    return goal ? goalView(goal) : missing();
  }

  async saveGoal(userId: string, body: Record<string, unknown>, id?: string) {
    const existing = id ? await this.db.goal.findUnique({ where: { id, userId } }) : null;
    if (id && !existing) return missing();
    const deadline = day(body.deadline, "deadline");
    if (iso(deadline) <= today() && (!existing || +existing.deadline !== +deadline)) invalid("deadline", "Выберите будущую дату.");
    const data = { title: text(body.title, "title", 100, true), target: money(body.target, "target"), deadline,
      initialSaved: money(body.initialSaved ?? 0, "initialSaved", true) };
    const goal = id
      ? await this.db.goal.update({ where: { id, userId }, data, include: { contributions } })
      : await this.db.goal.create({ data: { ...data, userId }, include: { contributions } });
    return goalView(goal);
  }

  async removeGoal(userId: string, id: string) {
    if (!(await this.db.goal.deleteMany({ where: { id, userId } })).count) missing();
    return { ok: true };
  }

  async contribute(userId: string, id: string, body: Record<string, unknown>) {
    const data = { amount: money(body.amount), date: day(body.date), comment: text(body.comment, "comment", 300) };
    if (iso(data.date) > today()) invalid("date", "Дата взноса не может быть в будущем.");
    await this.db.$transaction(async db => {
      const goal = await db.goal.findUnique({ where: { id, userId }, select: { id: true } });
      if (!goal) return missing();
      await db.contribution.create({ data: { ...data, goalId: id } });
    });
    return this.goal(userId, id);
  }

  async summary(userId: string, openingBalance: number, rawMonth: unknown, period: "month" | "year", report = false) {
    const month = rawMonth ?? currentMonth();
    const monthFrom = monthStart(month);
    const monthUntil = shiftMonth(monthFrom, 1);
    const todayValue = today();
    const live = month === todayValue.slice(0, 7);
    const monthComparisonUntil = live ? new Date(+day(todayValue) + 86_400_000) : monthUntil;
    const prior = shiftMonth(monthFrom, -1);
    const priorUntil = live ? new Date(Math.min(+monthFrom, +prior + Number(todayValue.slice(-2)) * 86_400_000)) : monthFrom;
    const start = period === "month" ? monthFrom : shiftMonth(monthFrom, -monthFrom.getUTCMonth());
    const end = shiftMonth(start, period === "month" ? 1 : 12);
    const [all, limits, rawGoals] = await Promise.all([
      this.db.transaction.findMany({ where: { userId }, orderBy: newest }),
      this.versions(userId, String(month)), this.readGoals(userId),
    ]);
    const rows = between(all, start, end);
    const current = between(all, monthFrom, monthComparisonUntil);
    const previous = between(all, prior, priorUntil);
    const monthlySpend = report && live ? current : between(all, monthFrom, monthUntil);
    const displayRows = report && live ? current : rows;
    const budgets = budgetsFor(limits, monthlySpend);
    const asOf = report && !live ? iso(new Date(+monthUntil - 86_400_000)) : todayValue;
    const goals = rawGoals.filter(goal => !report || live || iso(goal.createdAt) <= asOf)
      .map(goal => goalView({ ...goal, contributions: report ? goal.contributions.filter(row => iso(row.date) <= asOf) : goal.contributions }, asOf));
    const nearest = goals.find(goal => goal.status === "active");
    const notes = recommendations(budgets, current, previous, between(all, new Date(0), monthComparisonUntil), String(month), nearest);
    const liveYear = start.getUTCFullYear() === Number(todayValue.slice(0, 4));
    const prevYear = shiftMonth(start, -12);
    const prevYearMonth = shiftMonth(prevYear, Number(todayValue.slice(5, 7)) - 1);
    const prevYearEnd = liveYear
      ? new Date(Math.min(+shiftMonth(prevYearMonth, 1), +prevYearMonth + Number(todayValue.slice(-2)) * 86_400_000))
      : start;
    const previousSpend = sum(period === "month" ? previous : between(all, prevYear, prevYearEnd), "expense");
    const comparedSpend = sum(period === "month" ? current : liveYear ? between(all, start, new Date(+day(todayValue) + 86_400_000)) : rows, "expense");
    const chart = Array.from({ length: period === "year" ? 12 : Math.ceil((+end - +start) / 86_400_000 / 7) }, (_, index) => {
      const from = period === "year" ? shiftMonth(start, index) : new Date(+start + index * 7 * 86_400_000);
      const until = period === "year" ? shiftMonth(from, 1) : new Date(Math.min(+end, +from + 7 * 86_400_000));
      const entries = between(displayRows, from, until);
      return { date: iso(from), income: sum(entries, "income"), expense: sum(entries, "expense") };
    });
    return {
      month, period, asOf: live ? todayValue : null, income: sum(displayRows, "income"), expense: sum(displayRows, "expense"),
      balance: openingBalance + sum(all, "income") - sum(all, "expense"), categories: groupExpenses(displayRows), chart,
      recent: all.slice(0, 5).map(viewTransaction), budgets: budgets.filter(item => item.limit), goals,
      goal: nearest || null, notes: report ? notes : notes.slice(0, 3),
      comparison: previousSpend ? { previous: previousSpend, current: comparedSpend,
        percent: Math.round((comparedSpend - previousSpend) / previousSpend * 100),
        month: iso(period === "month" ? prior : prevYear).slice(0, 7) } : null,
    };
  }
}
