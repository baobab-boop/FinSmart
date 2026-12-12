import { HttpException } from "@nestjs/common";
import { Contribution, Goal, Kind, Transaction } from "@prisma/client";

export const categories = [
  { id: "groceries", name: "Продукты", type: Kind.expense, group: "groceries", color: "#7951ee" },
  { id: "transport", name: "Транспорт", type: Kind.expense, group: "other", color: "#47a7ef" },
  { id: "leisure", name: "Развлечения", type: Kind.expense, group: "leisure", color: "#ffa56c" },
  { id: "home", name: "Дом и коммунальные платежи", type: Kind.expense, group: "other", color: "#4bc5a3" },
  { id: "food", name: "Кафе и доставка", type: Kind.expense, group: "other", color: "#ef83ab" },
  { id: "clothes", name: "Одежда", type: Kind.expense, group: "clothes", color: "#6579dd" },
  { id: "electronics", name: "Электроника", type: Kind.expense, group: "electronics", color: "#bb85eb" },
  { id: "health", name: "Здоровье", type: Kind.expense, group: "other", color: "#16a9ac" },
  { id: "other-expense", name: "Другое", type: Kind.expense, group: "other", color: "#e1b04f" },
  { id: "uncategorized", name: "Без категории", type: Kind.expense, group: "other", color: "#a5a7be" },
  { id: "salary", name: "Зарплата", type: Kind.income, group: null, color: "#249b75" },
  { id: "freelance", name: "Подработка", type: Kind.income, group: null, color: "#249b75" },
  { id: "gifts", name: "Подарки", type: Kind.income, group: null, color: "#249b75" },
  { id: "other-income", name: "Другое", type: Kind.income, group: null, color: "#249b75" },
];

export function fail(status: number, code: string, message: string, fieldErrors?: Record<string, string>): never {
  throw new HttpException({ code, message, fieldErrors }, status);
}

export function invalid(field: string, message: string): never {
  return fail(400, "VALIDATION_ERROR", message, { [field]: message });
}

export function missing(): never {
  return fail(404, "NOT_FOUND", "Запись не найдена.");
}

export function text(value: unknown, field: string, max: number, required = false): string {
  if (value == null && !required) return "";
  if (typeof value !== "string" || value.includes("\0") || value.length > max || (required && !value.trim())) {
    return invalid(field, required ? `Заполните поле, максимум ${max} символов.` : `Допустимо до ${max} символов.`);
  }
  return value.trim();
}

export function money(value: unknown, field = "amount", zero = false): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < (zero ? 0 : 1) || value > 2_147_483_647) {
    return invalid(field, zero ? "Введите корректную неотрицательную сумму." : "Введите корректную сумму больше нуля.");
  }
  return value;
}

export function csvMoney(value: string) {
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return invalid("amount", "Некорректная сумма.");
  const [rubles, fraction = ""] = value.split(".");
  return money(Number(rubles) * 100 + Number(fraction.padEnd(2, "0")));
}

export function day(value: unknown, field = "date"): Date {
  if (typeof value !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) {
    return invalid(field, "Укажите корректную дату.");
  }
  const result = new Date(value + "T00:00:00.000Z");
  if (!Number.isFinite(+result) || iso(result) !== value) return invalid(field, "Укажите корректную дату.");
  return result;
}

export const iso = (value: Date) => value.toISOString().slice(0, 10);
export const today = () => new Intl.DateTimeFormat("sv-SE", {
  timeZone: process.env.APP_TIME_ZONE || "Asia/Yekaterinburg",
  year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date());
export const currentMonth = () => today().slice(0, 7);

export function monthStart(value: unknown): Date {
  if (typeof value !== "string" || !/^[1-9]\d{3}-\d{2}$/.test(value)) return invalid("month", "Укажите корректный месяц.");
  return day(value + "-01", "month");
}

export function shiftMonth(value: Date, count: number) {
  return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + count, 1));
}

export function kind(value: unknown): Kind {
  if (value !== Kind.expense && value !== Kind.income) return invalid("type", "Выберите тип операции.");
  return value;
}

export function category(value: unknown, type: Kind) {
  const found = categories.find(item => item.id === value && item.type === type);
  return found ?? invalid("categoryId", "Выберите категорию из списка.");
}

export const normalized = (value: string) => value.trim().toLocaleLowerCase("ru").replace(/\s+/g, " ");

export function suggest(description: string): string | null {
  const value = normalized(description);
  if (/метро|такси/.test(value)) return "transport";
  if (/супермаркет|магазин продуктов/.test(value)) return "groceries";
  if (/кафе|доставка еды/.test(value)) return "food";
  return null;
}

export function inputTransaction(body: Record<string, unknown>) {
  const type = kind(body.type);
  return {
    type, amount: money(body.amount), date: day(body.date),
    categoryId: category(body.categoryId, type).id,
    description: text(body.description, "description", 300),
  };
}

export const viewTransaction = ({ id, date, type, categoryId, amount, description }: Transaction) =>
  ({ id, date: iso(date), type, categoryId, amount, description });
export const rubles = (amount: number) => new Intl.NumberFormat("ru-RU", {
  style: "currency", currency: "RUB", maximumFractionDigits: 2, minimumFractionDigits: 0,
}).format(amount / 100);

export function groupExpenses(rows: Transaction[]) {
  const sums = new Map<string, number>();
  for (const row of rows) if (row.type === "expense") sums.set(row.categoryId, (sums.get(row.categoryId) || 0) + row.amount);
  return [...sums].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([categoryId, amount]) => ({ ...category(categoryId, "expense"), amount }));
}

export function goalView(goal: Goal & { contributions: Contribution[] }, asOf = today()) {
  const { id, title, target, initialSaved, deadline, contributions } = goal;
  const saved = initialSaved + contributions.reduce((sum, row) => sum + row.amount, 0);
  const left = Math.max(0, target - saved);
  const status = !left ? "complete" : iso(deadline) < asOf ? "expired" : "active";
  const now = day(asOf);
  const months = Math.max(1, (deadline.getUTCFullYear() - now.getUTCFullYear()) * 12 + deadline.getUTCMonth() - now.getUTCMonth());
  return {
    id, title, target, initialSaved, deadline: iso(deadline), saved, left, status,
    progress: Math.min(100, Math.floor(saved / target * 100)),
    monthly: status === "active" ? Math.ceil(left / months / 100) * 100 : 0,
    contributions: contributions.map(({ id, date, amount, comment }) => ({ id, date: iso(date), amount, comment })),
  };
}
