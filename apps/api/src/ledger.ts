import { HttpException, Injectable } from "@nestjs/common";
import { Prisma, Transaction } from "@prisma/client";
import { parse } from "csv-parse/sync";
import { Db } from "./db";
import {
  categories, category, currentMonth, csvMoney, day, fail, inputTransaction, invalid, iso, kind,
  missing, monthStart, normalized, shiftMonth, suggest, text, viewTransaction,
} from "./rules";

export const csvHeader = "date;amount;type;category;description";
export const csvExample = csvHeader + "\r\n2026-10-24;1840.00;expense;Продукты;Покупки на неделю\r\n";
export const newest = [{ date: "desc" }, { createdAt: "desc" }, { id: "desc" }] satisfies Prisma.TransactionOrderByWithRelationInput[];
type Input = ReturnType<typeof inputTransaction>;
type Row = { line: number; record?: Input; status: "ready" | "invalid" | "duplicate"; error?: string; raw: string[] };

const keyOf = (row: Input) => JSON.stringify([iso(row.date), row.type, row.amount, row.categoryId, normalized(row.description)]);

function parseRows(file: Buffer): Row[] {
  if (!file.length || file.length > 2 * 1024 * 1024) return invalid("file", "Нужен непустой CSV размером до 2 МБ.");
  let content: string;
  try { content = new TextDecoder("utf-8", { fatal: true }).decode(file); }
  catch { return invalid("file", "Сохраните файл в кодировке UTF-8."); }
  if (content.split(/\r\n|\n|\r/, 1)[0] !== csvHeader) return invalid("file", "Заголовок CSV не соответствует шаблону.");
  type CsvRecord = { record: string[]; info: { lines: number } };
  let records: CsvRecord[];
  try {
    records = parse(content, { delimiter: ";", relax_column_count: true, info: true, from_line: 2, skip_empty_lines: true }) as unknown as CsvRecord[];
  } catch {
    return invalid("file", "Нарушена структура CSV. Проверьте разделители и кавычки.");
  }
  if (!records.length || records.length > 1000) return invalid("file", "В файле должно быть от 1 до 1000 строк данных.");
  return records.map(({ record: raw, info }) => {
    const line = info.lines;
    try {
      if (raw.length !== 5) invalid("file", "В строке должно быть пять столбцов.");
      const [date, amount, typeValue, categoryName, description] = raw;
      const type = kind(typeValue);
      const categoryId = categoryName
        ? categories.find(item => item.name === categoryName && item.type === type)?.id
        : type === "income" ? "other-income" : suggest(description) || "uncategorized";
      return { line, raw, record: inputTransaction({ date, amount: csvMoney(amount), type, categoryId, description }), status: "ready" };
    } catch (error) {
      if (!(error instanceof HttpException)) throw error;
      const { message } = error.getResponse() as { message: string };
      return { line, status: "invalid", raw, error: message };
    }
  });
}

function markDuplicates(rows: Row[], existing: Transaction[]) {
  const known = new Set(existing.map(keyOf));
  return rows.map(row => {
    if (!row.record) return row;
    const key = keyOf(row.record);
    if (known.has(key)) return { ...row, status: "duplicate" as const };
    known.add(key);
    return { ...row, status: "ready" as const };
  });
}

function counts(rows: Row[]) {
  return { total: rows.length, ready: rows.filter(row => row.status === "ready").length,
    invalid: rows.filter(row => row.status === "invalid").length, duplicate: rows.filter(row => row.status === "duplicate").length };
}

async function lockUser(db: Prisma.TransactionClient, userId: string) {
  await db.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
}

@Injectable()
export class Ledger {
  constructor(private readonly db: Db) {}

  async list(userId: string, query: Record<string, unknown>) {
    const where: Prisma.TransactionWhereInput = { userId };
    if (query.month) {
      const start = monthStart(query.month);
      where.date = { gte: start, lt: shiftMonth(start, 1) };
    }
    if (query.from || query.to) {
      const from = query.from ? day(query.from, "from") : undefined;
      const to = query.to ? day(query.to, "to") : undefined;
      if (from && to && from > to) invalid("to", "Конец периода предшествует началу.");
      where.date = { gte: from, lte: to };
    }
    if (query.type) where.type = kind(query.type);
    if (query.category) {
      const item = categories.find(item => item.id === query.category);
      if (!item) return invalid("category", "Неизвестная категория.");
      where.categoryId = item.id;
    }
    const search = text(query.search, "search", 300);
    if (search) where.description = { contains: search, mode: "insensitive" };
    const rawPage = Number(query.page || 1);
    const requested = Number.isSafeInteger(rawPage) ? Math.max(1, rawPage) : 1;
    const [total, all] = await this.db.$transaction([
      this.db.transaction.count({ where }), this.db.transaction.count({ where: { userId } }),
    ]);
    const pages = Math.max(1, Math.ceil(total / 12));
    const page = Math.min(requested, pages);
    const rows = await this.db.transaction.findMany({ where, orderBy: newest, skip: (page - 1) * 12, take: 12 });
    return { rows: rows.map(viewTransaction), total, all, page, pages };
  }

  async get(userId: string, id: string) {
    const row = await this.db.transaction.findUnique({ where: { id, userId } });
    return row ? viewTransaction(row) : missing();
  }

  async create(userId: string, body: Record<string, unknown>) {
    const input = inputTransaction(body);
    const requestKey = text(body.requestKey, "requestKey", 80) || null;
    return this.db.$transaction(async db => {
      await lockUser(db, userId);
      if (requestKey) {
        const existing = await db.transaction.findUnique({ where: { userId_requestKey: { userId, requestKey } } });
        if (existing) return viewTransaction(existing);
      }
      return viewTransaction(await db.transaction.create({ data: { ...input, userId, requestKey } }));
    });
  }

  async update(userId: string, id: string, body: Record<string, unknown>) {
    const input = inputTransaction(body);
    return this.db.$transaction(async db => {
      await lockUser(db, userId);
      const changed = await db.transaction.updateManyAndReturn({ where: { id, userId }, data: input });
      return changed[0] ? viewTransaction(changed[0]) : missing();
    });
  }

  async remove(userId: string, id: string) {
    if (!(await this.db.transaction.deleteMany({ where: { id, userId } })).count) missing();
    return { ok: true };
  }

  async preview(userId: string, sessionHash: string, file: { buffer: Buffer; originalname: string } | undefined) {
    if (!file || !/\.csv$/i.test(file.originalname)) return invalid("file", "Выберите файл с расширением .csv.");
    const rows = parseRows(file.buffer);
    const classified = markDuplicates(rows, await this.db.transaction.findMany({ where: { userId } }));
    const batch = await this.db.$transaction(async db => {
      await db.importBatch.deleteMany({ where: { userId, result: { equals: Prisma.DbNull }, createdAt: { lt: new Date(Date.now() - 30 * 60_000) } } });
      return db.importBatch.create({ data: { userId, sessionHash, fileName: file.originalname.slice(0, 255),
        preview: rows.map(row => ({ ...row, ...(row.record ? { record: { ...row.record, date: iso(row.record.date) } } : {}) })) } });
    });
    return { id: batch.id, ...counts(classified), rows: classified.slice(0, 10).map(row => ({
      line: row.line, raw: row.record ? [iso(row.record.date), (row.record.amount / 100).toFixed(2), row.record.type,
        category(row.record.categoryId, row.record.type).name, row.record.description] : row.raw, status: row.status, error: row.error,
    })), errors: classified.filter(row => row.error).map(({ line, error }) => ({ line, error })) };
  }

  async confirm(userId: string, sessionHash: string, id: string) {
    return this.db.$transaction(async db => {
      await lockUser(db, userId);
      const batch = await db.importBatch.findUnique({ where: { id, userId, sessionHash } });
      if (!batch) return missing();
      if (batch.result) return batch.result;
      if (!batch.preview || Date.now() - +batch.createdAt > 30 * 60_000) return fail(410, "PREVIEW_EXPIRED", "Проверка устарела. Загрузите файл ещё раз.");
      const rows = (batch.preview as unknown as (Omit<Row, "record"> & { record?: Omit<Input, "date"> & { date: string } })[])
        .map(({ record, ...row }) => ({ ...row, record: record ? { ...record, date: day(record.date) } : undefined }));
      const classified = markDuplicates(rows, await db.transaction.findMany({ where: { userId } }));
      const data = classified.flatMap(row => row.status === "ready" && row.record
        ? [{ ...row.record, userId, batchId: id, source: "imported" as const }] : []);
      await db.transaction.createMany({ data });
      const result = { ...counts(classified), added: data.length };
      await db.importBatch.update({ where: { id }, data: { result, preview: Prisma.DbNull } });
      return result;
    });
  }

  async export(userId: string) {
    const rows = await this.db.transaction.findMany({ where: { userId }, orderBy: newest });
    const quote = (value: string) => '"' + value.replace(/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/, match => "'" + match).replaceAll('"', '""') + '"';
    return "\ufeff" + [csvHeader, ...rows.map(row => [
      iso(row.date), (row.amount / 100).toFixed(2), row.type, quote(category(row.categoryId, row.type).name), quote(row.description),
    ].join(";"))].join("\r\n") + "\r\n";
  }
}
