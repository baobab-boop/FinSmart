"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { CalendarDays, ChevronRight, FileUp, List, Search, Wallet } from "lucide-react";
import { api, formatMoney, formatMonth, kopeks, rubleInput, useResource, type Category, type Kind, type Summary, type Transaction } from "./data";
import { Button, Empty, ExpenseChart, Field, Form, GoalCard, Modal, Notes, PageTitle, Panel, PlusIcon, Status, Totals, TrendChart, TxRows } from "./components";
import { useSession, useUser } from "./shell";

export function TransactionForm({ row, close, saved, categories }: {
  row?: Transaction; close: () => void; saved: () => void; categories: Category[];
}) {
  const user = useUser();
  const [kind, setKind] = useState<Kind>(row?.type || "expense");
  const [description, setDescription] = useState(row?.description || "");
  const [category, setCategory] = useState(row?.categoryId || "");
  const [hint, setHint] = useState<string | null>(null);
  const requestKey = useRef("");

  async function checkSuggestion() {
    setHint(null);
    if (kind !== "expense" || category || !description.trim()) return;
    try {
      const result = await api<{ categoryId: string | null }>("/categories/suggestion?description=" + encodeURIComponent(description));
      setHint(result.categoryId);
    } catch { /* The user can still select a category. */ }
  }

  return <Modal title={row ? "Изменить операцию" : "Новая операция"} close={close}>
    <Form cancel={close} run={async form => {
      requestKey.current ||= crypto.randomUUID();
      await api(row ? "/transactions/" + row.id : "/transactions", row ? "PATCH" : "POST", {
        type: kind, amount: kopeks(form.get("amount")), categoryId: category, description,
        date: form.get("date"), requestKey: requestKey.current,
      });
      saved();
    }}>
      <div className="segmented field-tabs" aria-label="Тип операции">{(["expense", "income"] as const).map(type =>
        <button key={type} type="button" aria-pressed={kind === type} onClick={() => { if (kind !== type) { setKind(type); setCategory(""); setHint(null); } }}>{type === "expense" ? "Расход" : "Доход"}</button>)}</div>
      <div className="field-grid"><Field label="Сумма, ₽"><input name="amount" autoFocus inputMode="decimal" placeholder="0,00" defaultValue={row ? rubleInput(row.amount) : ""} required/></Field>
        <Field label="Дата"><input name="date" type="date" defaultValue={row?.date || user.today} required/></Field></div>
      <Field label="Категория"><select name="categoryId" required value={category} onChange={event => { setCategory(event.target.value); setHint(null); }}>
        <option value="">Выберите категорию</option>{categories.filter(item => item.type === kind).map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
      </select></Field>
      {hint && !category && kind === "expense" && <button type="button" className="suggestion" onClick={() => { setCategory(hint); setHint(null); }}>Подставить «{categories.find(item => item.id === hint)?.name}»</button>}
      <Field label="Комментарий" hint="Необязательно, до 300 символов"><textarea name="description" rows={3} maxLength={300} value={description}
        onChange={event => { setDescription(event.target.value); setHint(null); }} onBlur={checkSuggestion} placeholder="Например, продукты на неделю"/></Field>
    </Form>
  </Modal>;
}

export function Dashboard() {
  const user = useUser();
  const { toast } = useSession();
  const [period, setPeriod] = useState<"month" | "year">("month");
  const [month, setMonth] = useState(user.today.slice(0, 7));
  const [form, setForm] = useState(false);
  const summary = useResource<Summary>("/dashboard?" + new URLSearchParams({ period, month }));
  const dictionary = useResource<Category[]>("/categories");
  const data = summary.data;
  return <>
    <PageTitle title={`Привет, ${user.displayName}!`} description="Ваши доходы, расходы и накопления за выбранный период."
      action={<Button onClick={() => setForm(true)} disabled={!dictionary.data}><PlusIcon/>Добавить операцию</Button>}/>
    <div className="toolbar"><div className="period-label"><CalendarDays size={18}/>{period === "month" ? formatMonth(month) : month.slice(0, 4)}</div>
      <div className="actions"><input aria-label="Выберите месяц" className="compact-month" type="month" value={month} onChange={event => event.target.value && setMonth(event.target.value)}/>
      <div className="segmented"><button type="button" aria-pressed={period === "month"} onClick={() => setPeriod("month")}>Месяц</button>
        <button type="button" aria-pressed={period === "year"} onClick={() => setPeriod("year")}>Год</button></div></div>
    </div>
    {data ? <><Totals data={data}/>
      <div className="analytics-grid"><ExpenseChart data={data}/><TrendChart data={data}/></div>
      <div className="dashboard-bottom"><Panel title="Последние операции" action={<Link href="/transactions">Все операции <ChevronRight size={16}/></Link>}>
        {data.recent.length ? <TxRows rows={data.recent} categories={dictionary.data || []}/> :
          <Empty title="Операций пока нет" detail="Запишите первый доход или расход, чтобы начать учёт."
            action={<Button onClick={() => setForm(true)} disabled={!dictionary.data}><PlusIcon/>Добавить первую операцию</Button>} icon={<List/>}/>}
        </Panel><div className="dashboard-aside"><Panel title="Рекомендации"><Notes notes={data.notes}/></Panel>
          <Panel title="Финансовая цель">{data.goal ? <GoalCard goal={data.goal}/> :
            <Empty title="Создайте цель" detail="Определите сумму и срок будущей покупки." action={<Link className="btn secondary" href="/goals?new=1">Создать цель</Link>}/>}</Panel></div>
      </div>
    </> : <Status error={summary.error} retry={summary.reload}/>}
    {dictionary.error && <Status error={dictionary.error} retry={dictionary.reload}/>}
    {form && dictionary.data && <TransactionForm close={() => setForm(false)} categories={dictionary.data}
      saved={() => { setForm(false); summary.reload(); toast("Операция добавлена"); }}/>}
  </>;
}

type LedgerPage = { rows: Transaction[]; total: number; all: number; page: number; pages: number };
type Filters = { month: string; from: string; to: string; type: string; category: string; search: string };
const blank: Filters = { month: "", from: "", to: "", type: "", category: "", search: "" };

export function Transactions() {
  const user = useUser();
  const query = useSearchParams();
  const { toast } = useSession();
  const [filter, setFilter] = useState<Filters>(() => ({ ...blank, month: query.get("month") || "" }));
  const [range, setRange] = useState(false);
  const [page, setPage] = useState(1);
  const [edit, setEdit] = useState<Transaction | "create" | null>(null);
  const [remove, setRemove] = useState<Transaction | null>(null);
  const params = new URLSearchParams(Object.entries(filter).filter(([key, value]) => value && (range ? key !== "month" : key !== "from" && key !== "to")));
  params.set("page", String(page));
  const listing = useResource<LedgerPage>("/transactions?" + params);
  const dictionary = useResource<Category[]>("/categories");
  const data = listing.data;
  function update(key: keyof Filters, value: string) {
    setFilter(current => ({ ...current, [key]: value, ...(key === "type" ? { category: "" } : {}) }));
    setPage(1);
  }
  const tools = <><Link className="btn secondary" href="/import"><FileUp size={19}/>Импортировать CSV</Link>
    <Button onClick={() => setEdit("create")} disabled={!dictionary.data}><PlusIcon/>Добавить операцию</Button></>;
  return <>
    <PageTitle title="Операции" description="Управляйте доходами и расходами." action={tools}/>
    <div className="panel filter-bar"><Field label="Период"><select aria-label="Период" value={range ? "range" : filter.month ? "month" : "all"}
      onChange={event => { setRange(event.target.value === "range"); update("month", event.target.value === "month" ? user.today.slice(0, 7) : ""); }}>
      <option value="all">Всё время</option><option value="month">Месяц</option><option value="range">Диапазон дат</option></select></Field>
      {!range && filter.month && <Field label="Месяц"><input type="month" value={filter.month} onChange={event => update("month", event.target.value)}/></Field>}
      {range && <><Field label="С"><input type="date" value={filter.from} onChange={event => update("from", event.target.value)}/></Field>
        <Field label="По"><input type="date" value={filter.to} onChange={event => update("to", event.target.value)}/></Field></>}
      <Field label="Тип"><select value={filter.type} onChange={event => update("type", event.target.value)}><option value="">Все</option><option value="expense">Расходы</option><option value="income">Доходы</option></select></Field>
      <Field label="Категория"><select value={filter.category} onChange={event => update("category", event.target.value)}><option value="">Все категории</option>
        {dictionary.data?.filter(item => !filter.type || item.type === filter.type).map(item =>
          <option key={item.id} value={item.id}>{item.name}{item.name === "Другое" && !filter.type ? (item.type === "income" ? " (доходы)" : " (расходы)") : ""}</option>)}</select></Field>
      <Field label="Поиск по комментарию"><span className="search-field"><Search size={17}/><input value={filter.search} maxLength={300} placeholder="Найти операцию" onChange={event => update("search", event.target.value)}/></span></Field>
    </div>
    {dictionary.error && <Status error={dictionary.error} retry={dictionary.reload}/>}
    {data ? <Panel title={`Операции · ${data.total}`}>
      {data.rows.length ? <><TxRows rows={data.rows} categories={dictionary.data || []} action={row => <details className="row-menu">
        <summary aria-label="Действия с операцией">•••</summary><div className="dropdown right">
          <button type="button" onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); setEdit(row); }}>Редактировать</button>
          <button type="button" className="danger-text" onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); setRemove(row); }}>Удалить</button></div></details>}/>
        {data.pages > 1 && <div className="pagination"><Button kind="secondary" disabled={data.page === 1} onClick={() => setPage(data.page - 1)}>Назад</Button>
          <span>Страница {data.page} из {data.pages}</span><Button kind="secondary" disabled={data.page === data.pages} onClick={() => setPage(data.page + 1)}>Далее</Button></div>}</> :
        data.all ? <Empty title="По вашим фильтрам ничего не найдено" action={<Button kind="secondary" onClick={() => { setFilter(blank); setRange(false); setPage(1); }}>Сбросить фильтры</Button>} icon={<Search/>}/> :
          <Empty title="Операций пока нет" detail="Добавьте запись вручную или загрузите файл по шаблону." action={tools} icon={<Wallet/>}/>}
    </Panel> : <Status error={listing.error} retry={listing.reload}/>}
    {edit && dictionary.data && <TransactionForm close={() => setEdit(null)} categories={dictionary.data} row={edit === "create" ? undefined : edit}
      saved={() => { toast(edit === "create" ? "Операция добавлена" : "Операция обновлена"); setEdit(null); listing.reload(); }}/>}
    {remove && <Modal title="Удалить операцию?" close={() => setRemove(null)}><Form cancel={() => setRemove(null)} label="Удалить" danger run={async () => {
      await api("/transactions/" + remove.id, "DELETE"); setRemove(null); listing.reload(); toast("Операция удалена");
    }}><p>«{remove.description || dictionary.data?.find(item => item.id === remove.categoryId)?.name}» · {formatMoney(remove.amount)}. Суммы и графики будут пересчитаны.</p></Form></Modal>}
  </>;
}

type Preview = { id: string; total: number; ready: number; invalid: number; duplicate: number;
  rows: { line: number; raw: string[]; status: "ready" | "invalid" | "duplicate"; error?: string }[]; errors: { line: number; error: string }[] };
type Result = Pick<Preview, "total" | "invalid" | "duplicate"> & { added: number };
export function ImportScreen() {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  return <>
    <Link className="back-link" href="/transactions">К операциям</Link>
    <PageTitle title="Импорт CSV" description="Загрузите операции по шаблону ФинСмарт."/>
    {result ? <Panel title="Результат импорта"><Empty title={`Добавлено операций: ${result.added}`}
      detail={`Всего строк: ${result.total}. Ошибок: ${result.invalid}. Возможных дублей: ${result.duplicate}.`}
      action={<><Link className="btn primary" href="/transactions">Перейти к операциям</Link><Button kind="secondary" onClick={() => { setResult(null); setPreview(null); }}>Загрузить другой файл</Button></>}/></Panel>
      : preview ? <Panel title="Предпросмотр CSV"><div className="stat-chips">
        <span>Всего строк <b>{preview.total}</b></span><span>Можно импортировать <b>{preview.ready}</b></span>
        <span>Ошибок <b>{preview.invalid}</b></span><span>Возможных дублей <b>{preview.duplicate}</b></span></div>
        <div className="table-scroll"><table><thead><tr>{["Строка", "Дата", "Сумма, ₽", "Тип", "Категория", "Описание", "Статус"].map(item => <th key={item}>{item}</th>)}</tr></thead>
        <tbody>{preview.rows.map(row => <tr key={row.line}><td>{row.line}</td>{Array.from({ length: 5 }, (_, index) => <td key={index}>{row.raw[index] ?? "—"}</td>)}
          <td className={row.status === "invalid" ? "danger-text" : ""}>{row.status === "ready" ? "Готово" : row.status === "duplicate" ? "Возможный дубль" : row.error}</td></tr>)}</tbody></table></div>
        {preview.errors.length > 0 && <details className="csv-errors"><summary>Все ошибки строк ({preview.errors.length})</summary><ul>
          {preview.errors.map(item => <li key={item.line}>{item.line} — {item.error}</li>)}</ul></details>}
        <Form label={preview.ready ? "Импортировать" : "Посмотреть результат"} cancel={() => setPreview(null)}
          run={async () => setResult(await api<Result>("/imports/confirm", "POST", { id: preview.id }))}/>
      </Panel> : <Panel title="Выберите CSV"><div className="csv-help"><p>Файл UTF-8 до 2 МБ и 1000 строк. Дата в формате YYYY-MM-DD, тип expense или income, сумма в рублях с точкой.</p>
        <pre>date;amount;type;category;description{"\n"}2026-10-24;1840.00;expense;Продукты;Покупки на неделю</pre>
        <a className="btn secondary" href="/api/imports/template" download>Скачать пример шаблона</a></div>
        <Form label="Проверить файл" run={async data => setPreview(await api<Preview>("/imports/preview", "POST", data))}>
          <Field label="CSV-файл"><input name="file" type="file" accept=".csv,text/csv" required/></Field>
        </Form></Panel>}
  </>;
}
