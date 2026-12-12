"use client";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { CalendarDays, Target, Wallet } from "lucide-react";
import { api, formatDate, formatMoney, formatMonth, kopeks, rubleInput, useResource, type Budget, type Goal, type Summary } from "./data";
import { BudgetRow, Button, Empty, ExpenseChart, Field, Form, GoalCard, goalStatus, Modal, Notes, PageTitle, Panel, PlusIcon, Progress, Status, Totals } from "./components";
import { useSession, useUser } from "./shell";

export function Limits() {
  const query = useSearchParams();
  const { toast } = useSession();
  const resource = useResource<{ month: string; rows: Budget[] }>("/budgets");
  const [editing, setEditing] = useState<string | null>(() => query.get("category"));
  const [deleting, setDeleting] = useState<Budget | null>(null);
  const data = resource.data;
  const selected = data?.rows.find(row => row.categoryId === editing);
  return <>
    <PageTitle title="Лимиты расходов" description="Лимиты повторяются каждый месяц." action={<Button disabled={!data} onClick={() => setEditing("")}><PlusIcon/>Установить лимит</Button>}/>
    {data ? <><div className="toolbar"><div className="period-label"><CalendarDays size={18}/>{formatMonth(data.month)}</div></div>
      {!data.rows.some(row => row.limit) && <div className="panel"><Empty title="Лимитов пока нет" detail="Установите сумму для категории, чтобы отслеживать расходы."
        action={<Button onClick={() => setEditing("")}>Установить первый лимит</Button>} icon={<Wallet/>}/></div>}
      <div className="budget-grid">{data.rows.map(row => <div className="panel" key={row.categoryId}>
        <BudgetRow row={row} action={<Button kind="secondary" onClick={() => setEditing(row.categoryId)}>{row.limit ? "Изменить" : "Установить"}</Button>}/>
        {row.limit && <button className="text-button danger-text" type="button" onClick={() => setDeleting(row)}>Удалить лимит</button>}</div>)}</div>
      {editing !== null && <Modal title={selected?.limit ? "Изменить лимит" : "Установить лимит"} close={() => setEditing(null)}>
        <Form cancel={() => setEditing(null)} run={async form => {
          await api("/budgets", "POST", { categoryId: form.get("categoryId"), amount: kopeks(form.get("amount")) });
          setEditing(null); resource.reload(); toast("Лимит сохранён");
        }}><Field label="Категория"><select name="categoryId" value={selected?.categoryId || ""} onChange={event => setEditing(event.target.value)} required>
          <option value="">Выберите категорию</option>{data.rows.map(row => <option value={row.categoryId} key={row.categoryId}>{row.name}</option>)}</select></Field>
          <Field label="Месячный лимит, ₽"><input key={editing} name="amount" inputMode="decimal" required defaultValue={selected?.limit ? rubleInput(selected.limit) : ""}/></Field></Form>
      </Modal>}
      {deleting && <Modal title="Удалить лимит?" close={() => setDeleting(null)}>
        <Form label="Удалить" danger cancel={() => setDeleting(null)} run={async () => {
          await api("/budgets/" + deleting.categoryId, "DELETE"); setDeleting(null); resource.reload(); toast("Лимит удалён");
        }}><p>Лимит категории «{deleting.name}» будет удалён. Операции в этой категории сохранятся.</p></Form>
      </Modal>}
    </> : <Status error={resource.error} retry={resource.reload}/>}
  </>;
}

function GoalForm({ goal, close, saved }: { goal?: Goal; close: () => void; saved: (goal: Goal) => void }) {
  return <Modal title={goal ? "Изменить цель" : "Создать цель"} close={close}><Form cancel={close} run={async form => {
    saved(await api<Goal>(goal ? "/goals/" + goal.id : "/goals", goal ? "PATCH" : "POST", {
      title: form.get("title"), deadline: form.get("deadline"), target: kopeks(form.get("target"), "target"),
      initialSaved: kopeks(form.get("initialSaved"), "initialSaved", true),
    }));
  }}>
    <Field label="Название"><input name="title" defaultValue={goal?.title} required maxLength={100} placeholder="Например, поездка на Алтай"/></Field>
    <div className="field-grid"><Field label="Целевая сумма, ₽"><input name="target" inputMode="decimal" required defaultValue={goal ? rubleInput(goal.target) : ""}/></Field>
      <Field label="Дата достижения"><input name="deadline" type="date" required defaultValue={goal?.deadline}/></Field></div>
    <Field label="Стартовая сумма, ₽" hint="Необязательно"><input name="initialSaved" inputMode="decimal" defaultValue={goal ? rubleInput(goal.initialSaved) : ""} placeholder="0"/></Field>
  </Form></Modal>;
}

export function Goals() {
  const query = useSearchParams();
  const { toast } = useSession();
  const resource = useResource<Goal[]>("/goals");
  const [editing, setEditing] = useState(() => query.get("new") === "1");
  const data = resource.data;
  return <>
    <PageTitle title="Финансовые цели" description={data?.length ? "Всего зарезервировано " + formatMoney(data.reduce((sum, goal) => sum + goal.saved, 0)) : "Запланируйте накопления к нужной дате."}
      action={<Button onClick={() => setEditing(true)}><PlusIcon/>Создать цель</Button>}/>
    {data ? data.length ? <div className="goals-grid">{data.map(goal => <div className="panel" key={goal.id}><GoalCard goal={goal}/></div>)}</div>
      : <div className="panel"><Empty title="Целей пока нет" detail="Укажите сумму и дату, к которой хотите её накопить."
        icon={<Target/>} action={<Button onClick={() => setEditing(true)}><PlusIcon/>Создать цель</Button>}/></div>
      : <Status error={resource.error} retry={resource.reload}/>}
    {editing && <GoalForm close={() => setEditing(false)} saved={() => { setEditing(false); resource.reload(); toast("Цель создана"); }}/>}
  </>;
}

export function GoalDetail() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const user = useUser();
  const { toast } = useSession();
  const resource = useResource<Goal>("/goals/" + encodeURIComponent(id));
  const [modal, setModal] = useState<"edit" | "delete" | "contribute" | null>(null);
  const goal = resource.data;
  const close = () => setModal(null);
  return <><Link className="back-link" href="/goals">К целям</Link>
    {goal ? <>
      <PageTitle title={goal.title} description={"Срок — " + formatDate(goal.deadline)} action={<>
        <Button kind="secondary" onClick={() => setModal("edit")}>Изменить</Button>
        <Button kind="ghost" onClick={() => setModal("delete")}>Удалить</Button>
        <Button onClick={() => setModal("contribute")}><PlusIcon/>Добавить взнос</Button></>}/>
      <Panel title="Прогресс" action={<span className={"pill " + goal.status}>{goalStatus[goal.status]}</span>}>
        <div className="stat-chips"><span>Накоплено <b>{formatMoney(goal.saved)}</b></span><span>Осталось <b>{formatMoney(goal.left)}</b></span>
          <span>Целевая сумма <b>{formatMoney(goal.target)}</b></span><span>Прогресс <b>{goal.progress}%</b></span></div>
        <Progress value={goal.progress}/>{goal.monthly > 0 && <p>Рекомендуемый ежемесячный взнос — <b>{formatMoney(goal.monthly)}</b></p>}
        <p className="muted">Это виртуальная копилка. Взносы отмечают прогресс, деньги остаются на ваших счетах.</p>
      </Panel>
      <Panel title="История взносов">{goal.contributions.length ? <div className="tx-rows">{goal.contributions.map(row => <div className="tx-row" key={row.id}>
        <span className="tx-icon income"><PlusIcon/></span><div className="tx-name"><b>{row.comment || "Виртуальный взнос"}</b></div><time dateTime={row.date}>{formatDate(row.date)}</time>
        <strong className="income">+{formatMoney(row.amount)}</strong></div>)}</div> :
        <Empty title="Взносов пока нет" detail="Добавьте первое пополнение, чтобы увидеть его в истории." icon={<Target/>}/>}</Panel>
      {modal === "edit" && <GoalForm goal={goal} close={close} saved={() => { close(); resource.reload(); toast("Цель обновлена"); }}/>}
      {modal === "delete" && <Modal title="Удалить цель?" close={close}><Form danger label="Удалить" cancel={close} run={async () => {
        await api("/goals/" + id, "DELETE"); close(); toast("Цель удалена"); router.push("/goals");
      }}><p>Цель «{goal.title}» и история её взносов будут удалены.</p></Form></Modal>}
      {modal === "contribute" && <Modal title="Добавить взнос" close={close}><Form cancel={close} run={async form => {
        await api("/goals/" + id + "/contributions", "POST", { amount: kopeks(form.get("amount")), date: form.get("date"), comment: form.get("comment") });
        close(); resource.reload(); toast("Взнос добавлен");
      }}>
        <div className="field-grid"><Field label="Сумма, ₽"><input name="amount" inputMode="decimal" required/></Field>
          <Field label="Дата"><input name="date" type="date" defaultValue={user.today} max={user.today} required/></Field></div>
        <Field label="Комментарий" hint="Необязательно"><textarea name="comment" rows={3} maxLength={300}/></Field>
      </Form></Modal>}
    </> : <Status error={resource.error} retry={resource.reload}/>}</>;
}

export function Report() {
  const user = useUser();
  const [month, setMonth] = useState(user.today.slice(0, 7));
  const resource = useResource<Summary>("/reports?month=" + encodeURIComponent(month));
  const data = resource.data;
  return <>
    <PageTitle title={"Отчёт за " + formatMonth(month)} description={data?.asOf ? "Данные на " + formatDate(data.asOf) : "Итоги выбранного месяца."}
      action={<><input aria-label="Месяц отчёта" type="month" value={month} max={user.today.slice(0, 7)} onChange={event => event.target.value && setMonth(event.target.value)}/>
        <Link className="btn secondary" href={"/transactions?month=" + month}>Посмотреть операции</Link></>}/>
    {data ? <><Totals data={data}/><div className="analytics-grid"><ExpenseChart data={data}/><Panel title="Сравнение расходов">
      {data.comparison ? <div className="comparison">
        <div><small>За выбранный период</small><strong>{formatMoney(data.comparison.current)}</strong></div>
        <div><small>За сопоставимый прошлый период</small><strong>{formatMoney(data.comparison.previous)}</strong></div>
        <span className="pill">{data.comparison.percent > 0 ? "+" : ""}{data.comparison.percent}%</span>
      </div> : <Empty title="Для сравнения пока недостаточно данных" detail="Нужны расходы за сопоставимый предыдущий период."/>}
    </Panel></div><div className="analytics-grid">
      <Panel title="Лимиты за месяц" action={<Link href="/limits">Установить лимит</Link>}>
        {data.budgets.length ? data.budgets.map(row => <BudgetRow key={row.categoryId} row={row}/>) : <Empty title="Лимитов за этот месяц нет"/>}</Panel>
      <Panel title="Финансовые цели">{data.goals.length ? data.goals.map(goal => <GoalCard key={goal.id} goal={goal}/>) : <Empty title="Целей за этот месяц нет"/>}</Panel>
    </div><Panel title="Рекомендации"><Notes notes={data.notes}/></Panel></> : <Status error={resource.error} retry={resource.reload}/>}
  </>;
}
