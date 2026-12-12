"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { BookOpen, Download, ExternalLink, Gift, Laptop, Shirt, ShoppingBasket, Sparkles, Tag } from "lucide-react";
import { api, formatDate, formatMoney, useResource, type User } from "./data";
import { Button, Empty, Field, Form, Modal, PageTitle, Panel, Status } from "./components";
import { useSession, useUser } from "./shell";

type Offer = { id: string; title: string; merchant: string; group: string; oldPrice?: number; newPrice?: number; sourceUrl: string; checkedAt: string; validUntil: string };
type OffersData = { groups: Record<string, string>; rows: Offer[]; recommended: Offer[]; preferred: string | null; demo: boolean };
const offerIcons: Record<string, typeof Tag> = { groceries: ShoppingBasket, clothes: Shirt, electronics: Laptop, leisure: Sparkles, other: Gift };

function OfferCard({ offer, data }: { offer: Offer; data: OffersData }) {
  const Icon = offerIcons[offer.group] || Tag;
  const discount = offer.oldPrice && offer.newPrice ? Math.round(100 - offer.newPrice / offer.oldPrice * 100) : null;
  return <article className="offer-card panel"><div className={"offer-art " + offer.group}><Icon size={40} strokeWidth={1.55}/>
    {!!discount && <span className="discount">−{discount}%</span>}</div>
    <div className="offer-inner"><div className="between"><small>{offer.merchant}</small><span className="pill">{data.groups[offer.group]}</span></div>
      <h3>{offer.title}</h3><div className="offer-price">{offer.newPrice ? <strong>{formatMoney(offer.newPrice)}</strong> : <strong>{formatMoney(offer.oldPrice!)}</strong>}
        {offer.newPrice && offer.oldPrice ? <del>{formatMoney(offer.oldPrice)}</del> : null}</div>
      <small>До {formatDate(offer.validUntil)} · Проверено {formatDate(offer.checkedAt)}</small>
      <a className="btn secondary" href={offer.sourceUrl} target="_blank" rel="noopener noreferrer">
        {data.demo ? "Пример ссылки" : "Подробнее на сайте магазина"}<ExternalLink size={15}/></a></div></article>;
}

export function Offers() {
  const [group, setGroup] = useState("");
  const resource = useResource<OffersData>("/offers");
  const data = resource.data;
  const rows = data?.rows.filter(offer => !group || offer.group === group);
  return <><PageTitle title="Скидки и предложения" description={data?.demo ? "Примеры оформления каталога. Магазины и цены вымышлены." : "Действующие предложения со ссылками на первоисточник."}/>
    {data ? <><div className="offer-filters">{[["", "Все"], ...Object.entries(data.groups)].map(([id, title]) =>
      <button className="filter-chip" aria-pressed={group === id} type="button" key={id} onClick={() => setGroup(id)}>{title}</button>)}</div>
      {rows?.length ? <div className="offers-grid">{rows.map(offer => <OfferCard key={offer.id} offer={offer} data={data}/>)}</div> :
        <div className="panel"><Empty title={group ? "В этой категории пока нет предложений" : "Актуальных акций пока нет"} icon={<Tag/>}
          action={group ? <Button kind="secondary" onClick={() => setGroup("")}>Показать все предложения</Button> : undefined}/></div>}
      {data.recommended.length > 0 && <section className="offer-recommended"><PageTitle title={data.preferred ? "Рекомендуем вам" : "Популярные категории"}
        description={data.preferred ? "По крупнейшей категории расходов за текущий месяц." : undefined}/><div className="offers-grid">
        {data.recommended.map(offer => <OfferCard key={offer.id} offer={offer} data={data}/>)}</div></section>}
    </> : <Status error={resource.error} retry={resource.reload}/>}</>;
}

type ArticleData = { slug: string; title: string; intro: string; sections: [string, string][] };
export function Articles() {
  const resource = useResource<ArticleData[]>("/articles");
  return <><PageTitle title="Финансовая грамотность" description="Короткие материалы о бюджете, покупках и накоплениях."/>
    {resource.data ? <div className="articles-grid">{resource.data.map(article => <article className="panel article-card" key={article.slug}>
      <span className="goal-icon"><BookOpen size={20}/></span><h2>{article.title}</h2><p>{article.intro}</p>
      <Link className="btn secondary" href={"/learn/" + article.slug}>Читать</Link></article>)}</div> :
      <Status error={resource.error} retry={resource.reload}/>}</>;
}

export function Article() {
  const { slug } = useParams<{ slug: string }>();
  const resource = useResource<ArticleData>("/articles/" + encodeURIComponent(slug));
  const article = resource.data;
  return <><Link className="back-link" href="/learn">Все статьи</Link>
    {article ? <article className="panel article"><PageTitle title={article.title} description={article.intro}/>
      {article.sections.map(([title, paragraph]) => <section key={title}><h2>{title}</h2><p>{paragraph}</p></section>)}</article> :
      <Status error={resource.error} retry={resource.reload}/>}</>;
}

export function Profile() {
  const router = useRouter();
  const user = useUser();
  const { setUser, toast } = useSession();
  const [modal, setModal] = useState<"password" | "delete" | null>(null);
  const close = () => setModal(null);
  return <><PageTitle title="Профиль и настройки" description="Управляйте аккаунтом и своими данными."/>
    <div className="profile-grid"><Panel title="Профиль"><Form label="Сохранить" run={async data => {
      setUser(await api<User>("/me", "PATCH", { displayName: data.get("displayName") })); toast("Профиль обновлён");
    }}><Field label="Отображаемое имя"><input name="displayName" defaultValue={user.displayName} required maxLength={80}/></Field>
      <Field label="Email"><input value={user.email} readOnly/></Field><Field label="Валюта"><input value="Российский рубль (₽)" readOnly/></Field></Form></Panel>
    <div><Panel title="Безопасность">
      {!user.demo && <Button kind="secondary" onClick={() => setModal("password")}>Изменить пароль</Button>}
      <Form label="Выйти" run={async () => { await api("/auth/logout", "POST"); setUser(null); router.replace("/login"); }}/>
    </Panel><Panel title="Данные">
      <a className="btn secondary" href="/api/me/export-transactions" download><Download size={18}/>Экспортировать операции в CSV</a>
      <div className="profile-delete"><Button kind="danger" onClick={() => setModal("delete")}>Удалить аккаунт</Button></div></Panel></div></div>
    {modal === "password" && <Modal title="Изменить пароль" close={close}><Form cancel={close} run={async data => {
      await api("/me/password", "POST", Object.fromEntries(data)); close(); toast("Пароль изменён");
    }}>
      <Field label="Текущий пароль"><input name="oldPassword" type="password" autoComplete="current-password" required/></Field>
      <Field label="Новый пароль"><input name="password" type="password" autoComplete="new-password" minLength={8} maxLength={128} required/></Field>
      <Field label="Повторите новый пароль"><input name="repeat" type="password" autoComplete="new-password" minLength={8} maxLength={128} required/></Field>
    </Form></Modal>}
    {modal === "delete" && <Modal title="Удалить аккаунт?" close={close}><Form cancel={close} label="Удалить аккаунт" danger run={async data => {
      await api("/me", "DELETE", Object.fromEntries(data)); setUser(null); router.replace("/login");
    }}><p>Операции, цели, лимиты и профиль будут удалены без возможности восстановления.</p>
      <Field label="Введите УДАЛИТЬ"><input name="confirm" required autoComplete="off"/></Field>
      {!user.demo && <Field label="Текущий пароль"><input name="password" type="password" required autoComplete="current-password"/></Field>}
    </Form></Modal>}
  </>;
}
