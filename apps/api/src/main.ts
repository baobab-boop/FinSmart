import "reflect-metadata";
import {
  ArgumentsHost, Body, Catch, Controller, Delete, ExceptionFilter, Get, HttpException, Injectable, Module,
  Param, Patch, Post, Query, Req, Res, UploadedFile, UseInterceptors,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { FileInterceptor } from "@nestjs/platform-express";
import type { NextFunction, Request, Response } from "express";
import { Auth, profile } from "./auth";
import { articles, offerGroups, offers } from "./content";
import { Db } from "./db";
import { Finance } from "./finance";
import { csvExample, Ledger } from "./ledger";
import { categories, invalid, missing, suggest, text } from "./rules";

@Catch()
@Injectable()
class Errors implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    if (error instanceof HttpException) {
      const detail = error.getResponse();
      if (typeof detail === "object" && "code" in detail) return response.status(error.getStatus()).json(detail);
      const status = error.getStatus();
      return response.status(status).json({ code: "REQUEST_ERROR", message: status === 413 ? "Файл должен быть не больше 2 МБ." : "Проверьте данные запроса." });
    }
    console.error(error instanceof Error ? error.name : "Internal error");
    response.status(500).json({ code: "INTERNAL_ERROR", message: "Сервис временно недоступен. Попробуйте ещё раз." });
  }
}

@Controller()
class Api {
  constructor(private readonly auth: Auth, private readonly ledger: Ledger, private readonly finance: Finance) {}

  @Get("health") health() { return { ok: true }; }
  @Post("auth/login") login(@Body() body: Record<string, unknown>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.auth.login(body || {}, req, res);
  }
  @Post("auth/register") register(@Body() body: Record<string, unknown>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.auth.register(body || {}, req, res);
  }
  @Post("auth/demo") demo(@Req() req: Request, @Res({ passthrough: true }) res: Response) { return this.auth.demo(req, res); }
  @Post("auth/logout") logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) { return this.auth.logout(req, res); }
  @Post("auth/reset-request") resetRequest(@Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.auth.resetRequest(body || {}, req);
  }
  @Post("auth/reset-confirm") resetConfirm(@Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.auth.resetConfirm(body || {}, req);
  }

  @Get("me") async me(@Req() req: Request) { return profile((await this.auth.require(req)).user); }
  @Post("me/onboarding") async onboard(@Req() req: Request, @Body() body: Record<string, unknown>) {
    return this.auth.onboard((await this.auth.require(req)).user, body || {});
  }
  @Patch("me") async updateMe(@Req() req: Request, @Body() body: Record<string, unknown>) {
    return this.auth.update((await this.auth.require(req)).user, body || {});
  }
  @Post("me/password") async password(@Req() req: Request, @Body() body: Record<string, unknown>) {
    const session = await this.auth.require(req);
    return this.auth.changePassword(session.user, session.hash, body || {});
  }
  @Delete("me") async deleteMe(@Req() req: Request, @Body() body: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    return this.auth.remove((await this.auth.require(req)).user, body || {}, res);
  }
  @Get("me/export-transactions") async export(@Req() req: Request, @Res() res: Response) {
    const content = await this.ledger.export((await this.auth.require(req)).userId);
    res.attachment("finsmart-transactions.csv").type("text/csv; charset=utf-8").send(content);
  }

  @Get("categories") async categories(@Req() req: Request) { await this.auth.require(req); return categories; }
  @Get("categories/suggestion") async suggestion(@Req() req: Request, @Query("description") description: string) {
    await this.auth.require(req);
    return { categoryId: suggest(text(description, "description", 300)) };
  }
  @Get("transactions") async transactions(@Req() req: Request, @Query() query: Record<string, unknown>) {
    return this.ledger.list((await this.auth.require(req)).userId, query);
  }
  @Get("transactions/:id") async transaction(@Req() req: Request, @Param("id") id: string) {
    return this.ledger.get((await this.auth.require(req)).userId, id);
  }
  @Post("transactions") async createTransaction(@Req() req: Request, @Body() body: Record<string, unknown>) {
    return this.ledger.create((await this.auth.require(req)).userId, body || {});
  }
  @Patch("transactions/:id") async updateTransaction(@Req() req: Request, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    return this.ledger.update((await this.auth.require(req)).userId, id, body || {});
  }
  @Delete("transactions/:id") async deleteTransaction(@Req() req: Request, @Param("id") id: string) {
    return this.ledger.remove((await this.auth.require(req)).userId, id);
  }
  @Get("imports/template") async template(@Req() req: Request, @Res() res: Response) {
    await this.auth.require(req);
    res.attachment("finsmart-template.csv").type("text/csv; charset=utf-8").send("\ufeff" + csvExample);
  }
  @Post("imports/preview")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 0 } }))
  async preview(@Req() req: Request, @UploadedFile() file: { buffer: Buffer; originalname: string } | undefined) {
    const session = await this.auth.require(req);
    return this.ledger.preview(session.userId, session.hash, file);
  }
  @Post("imports/confirm")
  async confirm(@Req() req: Request, @Body("id") id: unknown) {
    const session = await this.auth.require(req);
    return this.ledger.confirm(session.userId, session.hash, text(id, "id", 80, true));
  }

  @Get("dashboard") async dashboard(@Req() req: Request, @Query("month") month: string, @Query("period") period: string) {
    const { user } = await this.auth.require(req);
    if (period && period !== "month" && period !== "year") invalid("period", "Выберите месяц или год.");
    return this.finance.summary(user.id, user.openingBalance, month, period === "year" ? "year" : "month");
  }
  @Get("reports") async report(@Req() req: Request, @Query("month") month: string) {
    const { user } = await this.auth.require(req);
    return this.finance.summary(user.id, user.openingBalance, month, "month", true);
  }
  @Get("budgets") async budgets(@Req() req: Request) { return this.finance.budgets((await this.auth.require(req)).userId); }
  @Post("budgets") async saveBudget(@Req() req: Request, @Body() data: Record<string, unknown>) {
    return this.finance.saveBudget((await this.auth.require(req)).userId, data?.categoryId, data?.amount ?? undefined);
  }
  @Delete("budgets/:id") async deleteBudget(@Req() req: Request, @Param("id") id: string) {
    return this.finance.saveBudget((await this.auth.require(req)).userId, id, null);
  }
  @Get("goals") async goals(@Req() req: Request) { return this.finance.goals((await this.auth.require(req)).userId); }
  @Post("goals") async createGoal(@Req() req: Request, @Body() body: Record<string, unknown>) {
    return this.finance.saveGoal((await this.auth.require(req)).userId, body || {});
  }
  @Get("goals/:id") async goal(@Req() req: Request, @Param("id") id: string) {
    return this.finance.goal((await this.auth.require(req)).userId, id);
  }
  @Patch("goals/:id") async updateGoal(@Req() req: Request, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    return this.finance.saveGoal((await this.auth.require(req)).userId, body || {}, id);
  }
  @Delete("goals/:id") async deleteGoal(@Req() req: Request, @Param("id") id: string) {
    return this.finance.removeGoal((await this.auth.require(req)).userId, id);
  }
  @Post("goals/:id/contributions") async contribute(@Req() req: Request, @Param("id") id: string, @Body() body: Record<string, unknown>) {
    return this.finance.contribute((await this.auth.require(req)).userId, id, body || {});
  }

  @Get("offers") async offers(@Req() req: Request, @Query("group") group?: string) {
    const { user } = await this.auth.require(req);
    if (group && !Object.hasOwn(offerGroups, group)) invalid("group", "Неизвестная категория.");
    const [all, summary] = await Promise.all([offers(user.demo), this.finance.summary(user.id, user.openingBalance, undefined, "month")]);
    const preferred = summary.categories[0]?.group || null;
    const recommended = preferred ? all.filter(offer => offer.group === preferred) : all.slice(0, 3);
    return { groups: offerGroups, rows: group ? all.filter(offer => offer.group === group) : all, recommended, preferred, demo: user.demo };
  }
  @Get("articles") async articles(@Req() req: Request) {
    await this.auth.require(req);
    return articles.map(({ slug, title, intro }) => ({ slug, title, intro }));
  }
  @Get("articles/:slug") async article(@Req() req: Request, @Param("slug") slug: string) {
    await this.auth.require(req);
    return articles.find(article => article.slug === slug) || missing();
  }
}

@Module({ controllers: [Api], providers: [Db, Auth, Ledger, Finance] })
class AppModule {}

async function main() {
  const app = await NestFactory.create(AppModule, { logger: ["error", "warn", "log"] });
  const origin = new URL(process.env.WEB_ORIGIN || "http://localhost:3000").origin;
  app.getHttpAdapter().getInstance().disable("x-powered-by");
  app.setGlobalPrefix("api");
  app.useGlobalFilters(new Errors());
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const incoming = req.headers.origin;
    const compatibleLoopback = process.env.NODE_ENV !== "production" && origin === "http://localhost:3000" &&
      incoming === "http://127.0.0.1:3000";
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) &&
        (req.headers["x-finsmart-request"] !== "1" || (incoming && incoming !== origin && !compatibleLoopback))) {
      res.status(403).json({ code: "FORBIDDEN", message: "Запрос не разрешён." });
      return;
    }
    next();
  });
  app.enableShutdownHooks();
  await app.listen(Number(process.env.PORT || 4000), process.env.API_HOST || "127.0.0.1");
}

void main();
