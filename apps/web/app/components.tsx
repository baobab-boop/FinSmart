"use client";

import Link from "next/link";
import { cloneElement, createContext, isValidElement, useContext, useEffect, useId, useRef, useState } from "react";
import type { FormEvent, ReactElement, ReactNode } from "react";
import { AlertCircle, ArrowDownLeft, ArrowUpRight, BarChart3, Check, ChevronRight, CircleHelp, Clock, Lightbulb, Plus, Sparkles, Target, Wallet, X } from "lucide-react";
import { ApiError, formatDate, formatMoney, type Budget, type Category, type Goal, type Note, type Summary, type Transaction } from "./data";

export function Brand() { return <span className="brand"><span><BarChart3 size={21} strokeWidth={2.6}/></span>Фин<span className="brand-smart">Смарт</span></span>; }
export function Button({ children, onClick, kind = "primary", type = "button", disabled }: {
  children: ReactNode; onClick?: () => void; kind?: "primary" | "secondary" | "danger" | "ghost"; type?: "button" | "submit"; disabled?: boolean;
}) { return <button className={"btn " + kind} type={type} onClick={onClick} disabled={disabled}>{children}</button>; }

export function PageTitle({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return <div className="page-title"><div><h1>{title}</h1>{description && <p>{description}</p>}</div>{action && <div className="actions">{action}</div>}</div>;
}

export function Status({ error, retry }: { error?: string; retry?: () => void }) {
  return <div className="panel status" role={error ? "alert" : "status"}>
    {error ? <><AlertCircle/><p>{error}</p>{retry && <Button kind="secondary" onClick={retry}>Повторить</Button>}</> : <><span className="spinner"/><p>Загрузка…</p></>}
  </div>;
}

export function Empty({ title, detail, action, icon = <Wallet/> }: { title: string; detail?: string; action?: ReactNode; icon?: ReactNode }) {
  return <div className="empty"><div className="empty-icon">{icon}</div><h3>{title}</h3>{detail && <p>{detail}</p>}{action && <div className="actions">{action}</div>}</div>;
}

export function Panel({ title, action, children, className = "" }: { title: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={"panel " + className}><header className="panel-head"><h2>{title}</h2>{action}</header>{children}</section>;
}

export function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} aria-labelledby={id} onCancel={event => { event.preventDefault(); close(); }}>
    <div className="modal-head"><h2 id={id}>{title}</h2><button type="button" className="icon-button" aria-label="Закрыть" onClick={close}><X size={20}/></button></div>
    {children}
  </dialog>;
}

const FieldErrors = createContext<Record<string, string>>({});

export function Form({ children, run, label = "Сохранить", cancel, danger = false }: {
  children?: ReactNode; run: (data: FormData) => Promise<void>; label?: string; cancel?: () => void; danger?: boolean;
}) {
  const locked = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current) return;
    locked.current = true;
    setPending(true);
    setError(null);
    try { await run(new FormData(event.currentTarget)); }
    catch (error) { setError(error instanceof ApiError ? error : new ApiError("Не удалось выполнить запрос. Повторите попытку.", 500)); }
    finally { locked.current = false; setPending(false); }
  }
  return <form className="form" onSubmit={submit}>
    <fieldset disabled={pending}><FieldErrors.Provider value={error?.fields ?? {}}>{children}</FieldErrors.Provider></fieldset>
    {error && <div className="form-error" role="alert">{error.message}</div>}
    <div className={"actions form-actions " + (cancel ? "" : "full-action")}>
      {cancel && <Button kind="secondary" onClick={cancel} disabled={pending}>Отмена</Button>}
      <Button type="submit" kind={danger ? "danger" : "primary"} disabled={pending}>{pending ? "Подождите…" : label}</Button>
    </div>
  </form>;
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  const id = useId();
  const errors = useContext(FieldErrors);
  const control = isValidElement(children) && typeof children.type === "string" && ["input", "select", "textarea"].includes(children.type)
    ? children as ReactElement<{ id?: string; name?: string; "aria-describedby"?: string; "aria-invalid"?: boolean }>
    : null;
  const error = control?.props.name ? errors[control.props.name] : undefined;
  if (!control) return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
  return <div className="field">
    <label htmlFor={id}>{label}</label>
    {cloneElement(control, { id, "aria-invalid": !!error, "aria-describedby": hint || error ? id + "-detail" : undefined })}
    {(hint || error) && <small id={id + "-detail"} className={error ? "danger-text" : ""}>{error || hint}</small>}
  </div>;
}

export function Progress({ value, tone = "normal" }: { value: number; tone?: string }) {
  return <div className={"progress " + tone} role="progressbar" aria-valuenow={Math.min(100, value)} aria-valuemin={0} aria-valuemax={100} aria-label="Прогресс">
    <span style={{ width: Math.max(0, Math.min(100, value)) + "%" }}/></div>;
}

export function Totals({ data }: { data: Summary }) {
  const metrics = [
    { label: "Доходы", amount: data.income, icon: ArrowDownLeft, tone: "green", note: "За выбранный период" },
    { label: "Расходы", amount: data.expense, icon: ArrowUpRight, tone: "peach",
      note: data.comparison ? `${data.comparison.percent > 0 ? "+" : ""}${data.comparison.percent}% к сопоставимому периоду` : "За выбранный период" },
    { label: "Учётный остаток", amount: data.balance, icon: Wallet, tone: "violet", note: "За всё время, с начальным остатком" },
  ];
  return <div className="metrics">{metrics.map(({ label, amount, icon: Icon, tone, note }) =>
    <div className={"metric " + tone} key={label}><div className="metric-head"><span>{label}</span><i><Icon size={20}/></i></div>
      <strong>{formatMoney(amount)}</strong><small>{note}</small></div>)}</div>;
}

export function ExpenseChart({ data }: { data: Summary }) {
  let offset = 0;
  const segments = data.categories.map(item => {
    const end = offset + item.amount / data.expense * 100;
    const segment = `${item.color} ${offset}% ${end}%`;
    offset = end;
    return segment;
  });
  return <Panel title="Расходы по категориям" className="donut-panel">{data.expense > 0 ?
    <div className="donut-layout"><div className="donut" style={{ background: "conic-gradient(" + segments.join(",") + ")" }}>
      <div><small>Всего расходов</small><strong>{formatMoney(data.expense)}</strong></div></div>
      <div className="legend-list">{data.categories.map(item => <div className="legend-row" key={item.id}>
        <i style={{ background: item.color }}/><span>{item.name}</span><b>{formatMoney(item.amount)}</b>
        <small>{Math.round(item.amount / data.expense * 100)}%</small></div>)}</div></div> :
    <Empty title="Пока нет расходов" detail="Распределение появится после первой записи." icon={<BarChart3/>}/>}</Panel>;
}

export function TrendChart({ data }: { data: Summary }) {
  const peak = Math.max(1, ...data.chart.flatMap(item => [item.income, item.expense]));
  return <Panel title="Динамика" className="trend-panel" action={<div className="trend-key"><span><i/>Доходы</span><span><i/>Расходы</span></div>}>
    {data.income || data.expense ? <div className="plot">
      <div className="plot-scale"><span>{formatMoney(peak)}</span><span>{formatMoney(Math.round(peak / 2))}</span><span>0 ₽</span></div>
      <div className="plot-main"><div className="bar-grid" style={{ gridTemplateColumns: `repeat(${data.chart.length}, 1fr)` }}>
        {data.chart.map(item => <div className="bars" key={item.date} title={`${formatDate(item.date)} · Доходы ${formatMoney(item.income)} · Расходы ${formatMoney(item.expense)}`}>
          <div className="bar income" style={{ height: item.income / peak * 100 + "%" }}/><div className="bar expense" style={{ height: item.expense / peak * 100 + "%" }}/>
        </div>)}</div>
        <div className="plot-labels" style={{ gridTemplateColumns: `repeat(${data.chart.length}, 1fr)` }}>{data.chart.map(item =>
          <span key={item.date}>{data.period === "year" ? new Intl.DateTimeFormat("ru-RU", { month: "short", timeZone: "UTC" }).format(new Date(item.date)).replace(".", "") : Number(item.date.slice(-2))}</span>)}</div></div>
    </div> : <Empty title="Нет данных за период" detail="Добавьте доход или расход, чтобы увидеть динамику." icon={<BarChart3/>}/>}
  </Panel>;
}

export function TxRows({ rows, categories, action }: { rows: Transaction[]; categories: Category[]; action?: (row: Transaction) => ReactNode }) {
  return <div className="tx-rows">{rows.map(row => {
    const category = categories.find(item => item.id === row.categoryId);
    const Icon = row.type === "income" ? ArrowDownLeft : ArrowUpRight;
    return <div className="tx-row" key={row.id}><span className={"tx-icon " + row.type}><Icon size={18}/></span>
      <div className="tx-name"><b>{row.description || category?.name}</b><small>{category?.name}{action ? " · " + (row.type === "income" ? "Доход" : "Расход") : ""}</small></div>
      <time dateTime={row.date}>{formatDate(row.date)}</time><strong className={row.type}>{row.type === "income" ? "+" : "−"}{formatMoney(row.amount)}</strong>
      {action?.(row)}</div>;
  })}</div>;
}

export function Notes({ notes }: { notes: Note[] }) {
  if (!notes.length) return <Empty title="Пока мало данных" detail="Добавьте операции за несколько недель для анализа." icon={<Lightbulb/>}/>;
  return <div className="notes">{notes.map(note => <div className={"note " + note.tone} key={note.id}>
    <span className="note-icon">{note.tone === "goal" ? <Target size={17}/> : note.tone === "repeat" ? <Clock size={17}/> : <Sparkles size={17}/>}</span>
    <div><b>{note.title}</b><p>{note.body}</p>{note.href && <Link href={note.href}>{note.action}<ChevronRight size={14}/></Link>}</div>
  </div>)}</div>;
}

export const goalStatus = { active: "Активна", complete: "Достигнута", expired: "Срок истёк" };
export function GoalCard({ goal }: { goal: Goal }) {
  return <div className="goal-card"><div className="goal-head"><span className="goal-icon"><Target size={21}/></span><span className={"pill " + goal.status}>{goalStatus[goal.status]}</span></div>
    <h3>{goal.title}</h3><small>До {formatDate(goal.deadline)}</small>
    <div className="between progress-label"><strong>{formatMoney(goal.saved)}</strong><span>из {formatMoney(goal.target)} · {goal.progress}%</span></div>
    <Progress value={goal.progress}/><div className="between goal-foot"><span>Осталось {formatMoney(goal.left)}</span><Link href={"/goals/" + goal.id}>Подробнее <ChevronRight size={15}/></Link></div>
    {goal.monthly > 0 && <p className="goal-monthly">Рекомендуемый взнос {formatMoney(goal.monthly)} / мес.</p>}
  </div>;
}

export function BudgetRow({ row, action }: { row: Budget; action?: ReactNode }) {
  return <div className="budget-row"><div className="between"><b>{row.name}</b>{action}</div>
    <div className="between progress-label"><span>{formatMoney(row.spent)}{row.limit ? " из " + formatMoney(row.limit) : " потрачено"}</span>
      {row.limit && <span className={"pill " + row.status}>{row.status === "over" ? "Превышен · " : row.status === "near" ? "Близко к лимиту · " : ""}{row.percent}%</span>}</div>
    {row.limit && <Progress value={row.percent} tone={row.status}/>}</div>;
}

export const PlusIcon = () => <Plus size={19}/>;
export const SuccessIcon = () => <Check size={19}/>;
export const HelpIcon = () => <CircleHelp size={17}/>;
