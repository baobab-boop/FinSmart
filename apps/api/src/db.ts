import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";

@Injectable()
export class Db extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  onModuleInit() { return this.$connect(); }
  onModuleDestroy() { return this.$disconnect(); }
}
