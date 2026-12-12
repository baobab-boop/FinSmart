"use client";

import { useCallback, useEffect, useState } from "react";

export type User = { id: string; email: string; displayName: string; openingBalance: number; onboardingDone: boolean; demo: boolean; today: string };
export type Kind = "expense" | "income";
export type Category = { id: string; name: string; type: Kind; color: string; group: string | null };
export type Transaction = { id: string; date: string; type: Kind; amount: number; categoryId: string; description: string };
export type Goal = { id: string; title: string; target: number; initialSaved: number; deadline: string; saved: number; left: number;
  progress: number; monthly: number; status: "active" | "complete" | "expired";
  contributions: { id: string; date: string; amount: number; comment: string }[] };
export type Budget = { categoryId: string; name: string; spent: number; limit: number | null; percent: number; status: "normal" | "near" | "over" };
export type Note = { id: string; title: string; body: string; tone: string; action?: string; href?: string };
export type Summary = { month: string; period: "month" | "year"; asOf: string | null; income: number; expense: number; balance: number;
  categories: (Category & { amount: number })[]; chart: { date: string; income: number; expense: number }[];
  recent: Transaction[]; budgets: Budget[]; goals: Goal[]; goal: Goal | null; notes: Note[];
  comparison: { current: number; previous: number; percent: number; month: string } | null };

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly fields: Record<string, string> = {}) { super(message); }
}

export async function api<T>(path: string, method = "GET", body?: unknown, signal?: AbortSignal): Promise<T> {
  const multipart = body instanceof FormData;
  const response = await fetch("/api" + path, {
    method, cache: "no-store", signal,
    headers: { "X-FinSmart-Request": "1", ...(!multipart && body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: multipart ? body : body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && !path.startsWith("/auth/") && path !== "/me") window.dispatchEvent(new Event("finsmart:expired"));
    throw new ApiError(data?.message || "Сервис временно недоступен. Повторите попытку.", response.status, data?.fieldErrors);
  }
  return data as T;
}

export function useResource<T>(path: string) {
  const [resource, setResource] = useState<{ path: string; data?: T; error?: string }>({ path: "" });
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => {
    setResource({ path: "" });
    setRevision(value => value + 1);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    api<T>(path, "GET", undefined, controller.signal).then(data => {
      if (!controller.signal.aborted) setResource({ path, data });
    }).catch(error => {
      if (!controller.signal.aborted) setResource({ path, error: error.message });
    });
    return () => controller.abort();
  }, [path, revision]);
  return { data: resource.path === path ? resource.data : undefined, error: resource.path === path ? resource.error : undefined, reload };
}

export const formatMoney = (value: number) => new Intl.NumberFormat("ru-RU", {
  style: "currency", currency: "RUB", maximumFractionDigits: 2, minimumFractionDigits: 0,
}).format(value / 100);
export const formatDate = (value: string) => new Intl.DateTimeFormat("ru-RU", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
}).format(new Date(value + "T00:00:00Z"));
export const formatMonth = (value: string) => new Intl.DateTimeFormat("ru-RU", {
  month: "long", year: "numeric", timeZone: "UTC",
}).format(new Date(value + "-01T00:00:00Z"));
export const rubleInput = (value: number) => (value / 100).toFixed(2).replace(/\.00$/, "");
export function kopeks(value: FormDataEntryValue | null, field = "amount", optional = false) {
  const raw = String(value ?? "").trim().replace(",", ".");
  if (!raw && optional) return 0;
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) throw new ApiError("Введите корректную сумму.", 400, { [field]: "Укажите рубли и до двух знаков после запятой." });
  const [rubles, fraction = ""] = raw.split(".");
  return Number(rubles) * 100 + Number(fraction.padEnd(2, "0"));
}
