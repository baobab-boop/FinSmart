import type { Metadata } from "next";
import { Suspense } from "react";
import { Shell } from "./shell";
import "./style.css";

export const metadata: Metadata = {
  title: "ФинСмарт — личные финансы",
  description: "Учёт доходов и расходов, месячные лимиты и финансовые цели.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="ru"><body><Suspense fallback={<div className="startup">ФинСмарт</div>}><Shell>{children}</Shell></Suspense></body></html>;
}
