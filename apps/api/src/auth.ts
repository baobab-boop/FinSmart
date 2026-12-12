import { Injectable } from "@nestjs/common";
import { Prisma, User } from "@prisma/client";
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { Request, Response } from "express";
import nodemailer from "nodemailer";
import { currentMonth, day, fail, invalid, money, shiftMonth, text, today } from "./rules";
import { Db } from "./db";

const derive = promisify(scrypt);
const cookieName = "finsmart_session";
const sessionLife = 7 * 24 * 3600 * 1000;
const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const token = () => randomBytes(32).toString("base64url");
const duplicate = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

function email(value: unknown) {
  const address = text(value, "email", 254, true).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) invalid("email", "Проверьте адрес электронной почты.");
  return address;
}

function password(value: unknown) {
  if (typeof value !== "string" || value.length < 8 || value.length > 128) {
    return invalid("password", "Введите пароль длиной от 8 до 128 символов.");
  }
  return value;
}

async function hashPassword(value: string) {
  const salt = randomBytes(16).toString("hex");
  return salt + ":" + ((await derive(value, salt, 64)) as Buffer).toString("hex");
}

async function matches(value: string, saved: string) {
  const [salt, hash] = saved.split(":");
  const expected = Buffer.from(hash || "00".repeat(64), "hex");
  return timingSafeEqual((await derive(value, salt, 64)) as Buffer, expected);
}

export function profile(user: User) {
  const { id, email, displayName, openingBalance, onboardingDone, demo } = user;
  return { id, email: demo ? "Демонстрационный аккаунт" : email, displayName, openingBalance, onboardingDone, demo, today: today() };
}

@Injectable()
export class Auth {
  private readonly requests = new Map<string, { count: number; until: number }>();
  private readonly origin = new URL(process.env.WEB_ORIGIN || "http://localhost:3000");
  private readonly mail = process.env.SMTP_URL ? nodemailer.createTransport(process.env.SMTP_URL) : null;
  private readonly cookieOptions = { httpOnly: true, secure: this.origin.protocol === "https:", sameSite: "lax" as const, path: "/" };

  constructor(private readonly db: Db) {}

  private throttle(key: string, maximum: number) {
    const now = Date.now();
    for (const [id, entry] of this.requests) if (entry.until <= now) this.requests.delete(id);
    const entry = this.requests.get(key) || { count: 0, until: now + 15 * 60_000 };
    if (++entry.count > maximum) fail(429, "TOO_MANY_REQUESTS", "Слишком много запросов. Повторите позже.");
    this.requests.set(key, entry);
  }

  private async session(user: User, response: Response) {
    const value = token();
    await this.db.session.create({ data: { hash: digest(value), userId: user.id, expiresAt: new Date(Date.now() + sessionLife) } });
    response.cookie(cookieName, value, { ...this.cookieOptions, maxAge: sessionLife });
    return profile(user);
  }

  private sessionHash(request: Request) {
    const value = request.headers.cookie?.match(/(?:^|;\s*)finsmart_session=([\w-]{43})(?:;|$)/)?.[1];
    return value ? digest(value) : "";
  }

  async require(request: Request) {
    const session = await this.db.session.findUnique({ where: { hash: this.sessionHash(request) }, include: { user: true } });
    if (!session || session.expiresAt <= new Date()) return fail(401, "UNAUTHORIZED", "Войдите в аккаунт.");
    return session;
  }

  async register(body: Record<string, unknown>, request: Request, response: Response) {
    this.throttle("register:" + request.ip, 12);
    const address = email(body.email);
    const secret = password(body.password);
    if (secret !== body.repeat) invalid("repeat", "Пароли не совпадают.");
    const displayName = text(body.displayName, "displayName", 80);
    const passwordHash = await hashPassword(secret);
    try {
      return await this.session(await this.db.user.create({ data: { email: address, passwordHash, displayName } }), response);
    } catch (error) {
      if (duplicate(error)) return fail(400, "REGISTER_ERROR", "Не удалось создать аккаунт. Проверьте данные или войдите.");
      throw error;
    }
  }

  async login(body: Record<string, unknown>, request: Request, response: Response) {
    this.throttle("login:" + request.ip, 25);
    const address = email(body.email);
    this.throttle("login:email:" + address, 8);
    const secret = password(body.password);
    const user = await this.db.user.findUnique({ where: { email: address } });
    const allowed = await matches(secret, user?.passwordHash || "00000000000000000000000000000000");
    if (!user || !allowed || user.demo) return fail(401, "INVALID_CREDENTIALS", "Проверьте email и пароль.");
    return this.session(user, response);
  }

  async demo(request: Request, response: Response) {
    this.throttle("demo:" + request.ip, 15);
    const old = new Date(Date.now() - sessionLife);
    await this.db.user.deleteMany({ where: { demo: true, createdAt: { lt: old } } });
    const month = day(currentMonth() + "-01");
    const catalog = [
      ["groceries", "Продукты на неделю", 184000], ["transport", "Такси", 64000],
      ["home", "Коммунальные услуги", 560000], ["food", "Кофе и завтрак", 39000],
      ["leisure", "Билеты в кино", 142000], ["groceries", "Супермаркет", 232000],
      ["health", "Аптека", 186000], ["other-expense", "Подписка на музыку", 29900],
      ["clothes", "Новая обувь", 460000], ["groceries", "Фрукты и овощи", 98000],
      ["transport", "Проездной", 144000], ["food", "Доставка еды", 131500],
      ["electronics", "Наушники", 390000],
    ] as const;
    const maxDay = Number(today().slice(-2));
    const transactions = [-2, -1, 0].flatMap(offset => {
      const base = shiftMonth(month, offset).toISOString().slice(0, 7);
      const rows = catalog.map(([categoryId, description, amount], index) => ({
        categoryId, description, amount: offset === 0 || index === 7 ? amount : Math.floor(amount * 0.8),
        type: "expense" as const, date: day(base + "-" + String(Math.min(1 + index, offset === 0 ? maxDay : 28)).padStart(2, "0")),
      }));
      return [...rows, { categoryId: "salary", description: "Зарплата", amount: 6800000, type: "income" as const, date: day(base + "-01") }];
    });
    const user = await this.db.user.create({ data: {
      email: randomUUID() + "@demo.invalid", passwordHash: await hashPassword(token()), displayName: "Алекс",
      openingBalance: 1250000, onboardingDone: true, demo: true,
      transactions: { createMany: { data: transactions } },
      limits: { create: [{ categoryId: "groceries", amount: 600000, month: currentMonth() }, { categoryId: "food", amount: 150000, month: currentMonth() }] },
      goals: { create: { title: "Поездка на Алтай", target: 5000000, initialSaved: 1800000, deadline: shiftMonth(month, 6) } },
    } });
    return this.session(user, response);
  }

  async logout(request: Request, response: Response) {
    await this.db.session.deleteMany({ where: { hash: this.sessionHash(request) } });
    response.clearCookie(cookieName, this.cookieOptions);
    return { ok: true };
  }

  async onboard(user: User, body: Record<string, unknown>) {
    const skip = body.skip === true;
    await this.db.user.updateMany({ where: { id: user.id, onboardingDone: false }, data: {
      onboardingDone: true,
      displayName: (skip ? user.displayName : text(body.displayName, "displayName", 80)) || "Пользователь",
      openingBalance: skip ? 0 : money(body.openingBalance ?? 0, "openingBalance", true),
    } });
    return profile(await this.db.user.findUniqueOrThrow({ where: { id: user.id } }));
  }

  async update(user: User, body: Record<string, unknown>) {
    return profile(await this.db.user.update({ where: { id: user.id }, data: { displayName: text(body.displayName, "displayName", 80, true) } }));
  }

  async changePassword(user: User, hash: string, body: Record<string, unknown>) {
    if (user.demo) fail(400, "DEMO_ACCOUNT", "В деморежиме пароль не меняется.");
    if (!(await matches(password(body.oldPassword), user.passwordHash))) invalid("oldPassword", "Текущий пароль неверен.");
    const secret = password(body.password);
    if (secret !== body.repeat) invalid("repeat", "Пароли не совпадают.");
    const passwordHash = await hashPassword(secret);
    await this.db.$transaction([
      this.db.user.update({ where: { id: user.id, passwordHash: user.passwordHash }, data: { passwordHash } }),
      this.db.session.deleteMany({ where: { userId: user.id, hash: { not: hash } } }),
      this.db.passwordReset.deleteMany({ where: { userId: user.id } }),
    ]);
    return { ok: true };
  }

  async remove(user: User, body: Record<string, unknown>, response: Response) {
    if (body.confirm !== "УДАЛИТЬ") invalid("confirm", "Введите УДАЛИТЬ.");
    if (!user.demo && !(await matches(password(body.password), user.passwordHash))) invalid("password", "Пароль неверен.");
    await this.db.user.delete({ where: { id: user.id, passwordHash: user.passwordHash } });
    response.clearCookie(cookieName, this.cookieOptions);
    return { ok: true };
  }

  async resetRequest(body: Record<string, unknown>, request: Request) {
    this.throttle("reset:" + request.ip, 10);
    const address = email(body.email);
    this.throttle("reset:email:" + address, 4);
    if (!this.mail) fail(503, "MAIL_UNAVAILABLE", "Отправка писем сейчас недоступна.");
    const user = await this.db.user.findUnique({ where: { email: address } });
    if (user && !user.demo) {
      const value = token();
      const hash = digest(value);
      await this.db.passwordReset.create({ data: { hash, userId: user.id, expiresAt: new Date(Date.now() + 30 * 60_000) } });
      const url = new URL("/reset-password#token=" + value, this.origin).href;
      void this.mail!.sendMail({
        from: process.env.MAIL_FROM || "ФинСмарт <no-reply@finsmart.example>", to: address,
        subject: "Восстановление пароля ФинСмарт", text: "Ссылка действует 30 минут.\n\n" + url,
      }).catch(async () => {
        console.error("Не удалось доставить письмо восстановления.");
        await this.db.passwordReset.deleteMany({ where: { hash } }).catch(() => {});
      });
    }
    return { ok: true };
  }

  async resetConfirm(body: Record<string, unknown>, request: Request) {
    this.throttle("reset-confirm:" + request.ip, 15);
    const value = text(body.token, "token", 80, true);
    const secret = password(body.password);
    if (secret !== body.repeat) invalid("repeat", "Пароли не совпадают.");
    const hash = digest(value);
    const passwordHash = await hashPassword(secret);
    await this.db.$transaction(async db => {
      const now = new Date();
      const record = await db.passwordReset.findUnique({ where: { hash } });
      if (!record) return fail(400, "RESET_EXPIRED", "Ссылка недействительна или истекла.");
      const updated = await db.passwordReset.updateMany({ where: { hash, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now } });
      if (!updated.count) return fail(400, "RESET_EXPIRED", "Ссылка недействительна или истекла.");
      await db.user.update({ where: { id: record.userId }, data: { passwordHash } });
      await db.session.deleteMany({ where: { userId: record.userId } });
    });
    return { ok: true };
  }
}
