"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { BarChart3, CircleCheck, ShieldCheck, Sparkles, Target, Wallet } from "lucide-react";
import { api, kopeks, type User } from "./data";
import { Brand, Button, Field, Form } from "./components";
import { useSession, useUser } from "./shell";

function AuthFrame({ title, detail, children }: { title: string; detail: string; children: React.ReactNode }) {
  return <main className="auth-layout"><section className="auth-side">
    <Link href="/login" aria-label="ФинСмарт"><Brand/></Link>
    <div className="auth-copy"><h2>Личные финансы<br/>под контролем</h2>
      <p>Ведите учёт, планируйте траты и следите за прогрессом накоплений.</p>
      <div className="auth-features"><span><BarChart3 size={18}/> Доходы и расходы</span><span><Target size={18}/> Финансовые цели</span><span><Wallet size={18}/> Месячные лимиты</span></div></div>
    <div className="auth-art" aria-hidden="true"><div className="art-chart"><i/><i/><i/><i/><i/><i/></div><div className="art-spark"><Sparkles size={30}/></div></div>
  </section><section className="auth-main"><div className="auth-form"><h1>{title}</h1><p>{detail}</p>{children}</div></section></main>;
}

export function AuthScreen({ mode }: { mode: "login" | "register" | "forgot" | "reset" }) {
  const router = useRouter();
  const { setUser } = useSession();
  const [sent, setSent] = useState(false);
  const [token, setToken] = useState("");
  const [demoPending, setDemoPending] = useState(false);
  const [demoError, setDemoError] = useState("");
  const reset = mode === "reset";
  const registration = mode === "register";
  const forgot = mode === "forgot";
  const login = mode === "login";
  useEffect(() => {
    if (reset) {
      const value = new URLSearchParams(window.location.hash.slice(1)).get("token") || "";
      if (value) {
        setToken(value);
        window.history.replaceState(null, "", window.location.pathname);
      }
    }
  }, [reset]);

  async function submit(data: FormData) {
    const body = Object.fromEntries(data);
    if (forgot || reset) {
      await api(forgot ? "/auth/reset-request" : "/auth/reset-confirm", "POST", reset ? { ...body, token } : body);
      setSent(true);
      return;
    }
    const user = await api<User>("/auth/" + mode, "POST", body);
    setUser(user);
    router.replace(user.onboardingDone ? "/" : "/onboarding");
  }
  async function demo() {
    setDemoPending(true);
    setDemoError("");
    try { const user = await api<User>("/auth/demo", "POST"); setUser(user); router.replace("/"); }
    catch (error) { setDemoError(error instanceof Error ? error.message : "Не удалось открыть деморежим."); }
    finally { setDemoPending(false); }
  }
  const title = login ? "Вход в ФинСмарт" : registration ? "Создайте аккаунт" : forgot ? "Восстановление пароля" : "Установите новый пароль";
  return <AuthFrame title={title} detail={login ? "Войдите, чтобы открыть свой бюджет." : registration ? "Начните вести личный бюджет." : forgot ? "Укажите email, который использовали при регистрации." : "Пароль должен содержать от 8 до 128 символов."}>
    {sent ? <div className="success-box" role="status"><CircleCheck size={20}/>{forgot ? "Если аккаунт с таким email существует, мы отправим инструкцию." : "Пароль сохранён. Войдите с новым паролем."}</div> :
      <Form run={submit} label={login ? "Войти" : registration ? "Зарегистрироваться" : forgot ? "Отправить инструкцию" : "Сохранить пароль"}>
        {registration && <Field label="Имя"><input name="displayName" autoComplete="name" maxLength={80} placeholder="Как к вам обращаться"/></Field>}
        {!reset && <Field label="Email"><input name="email" type="email" autoComplete="email" maxLength={254} required placeholder="name@example.com"/></Field>}
        {!forgot && <Field label={reset ? "Новый пароль" : "Пароль"}><input name="password" type="password" autoComplete={login ? "current-password" : "new-password"} minLength={8} maxLength={128} required placeholder="От 8 символов"/></Field>}
        {(registration || reset) && <Field label="Повторите пароль"><input name="repeat" type="password" autoComplete="new-password" minLength={8} maxLength={128} required/></Field>}
        {login && <Link className="forgot" href="/forgot-password">Забыли пароль?</Link>}
      </Form>}
    {login ? <><p className="auth-switch">Нет аккаунта? <Link href="/register">Зарегистрироваться</Link></p>
      <div className="demo-action"><Button kind="secondary" disabled={demoPending} onClick={demo}><Sparkles size={17}/>{demoPending ? "Открываем…" : "Открыть деморежим"}</Button>
      {demoError && <p className="form-error" role="alert">{demoError}</p>}</div></> :
      <p className="auth-switch"><Link href="/login">{registration ? "Уже есть аккаунт? Войти" : "Вернуться ко входу"}</Link></p>}
  </AuthFrame>;
}

export function Onboarding() {
  const user = useUser();
  const { setUser } = useSession();
  const router = useRouter();
  const [error, setError] = useState("");
  const [skipping, setSkipping] = useState(false);
  async function complete(body: Record<string, unknown>) {
    const next = await api<User>("/me/onboarding", "POST", body);
    setUser(next);
    router.replace("/");
  }
  async function skip() {
    setSkipping(true);
    try { await complete({ skip: true }); }
    catch (error) { setError(error instanceof Error ? error.message : "Не удалось сохранить настройки."); }
    finally { setSkipping(false); }
  }
  return <AuthFrame title="Настроим ФинСмарт" detail="Укажите имя и остаток, с которого начнёте учёт.">
    <Form run={data => complete({ displayName: data.get("displayName"), openingBalance: kopeks(data.get("openingBalance"), "openingBalance", true) })} label="Продолжить">
      <Field label="Как к вам обращаться"><input name="displayName" defaultValue={user.displayName} maxLength={80} autoComplete="name"/></Field>
      <Field label="Начальный остаток, ₽" hint="Это сумма, которая уже была у вас до начала учёта."><input name="openingBalance" inputMode="decimal" placeholder="0"/></Field>
    </Form><div className="auth-switch"><Button kind="ghost" disabled={skipping} onClick={skip}><ShieldCheck size={17}/>Пропустить</Button>{error && <p className="form-error">{error}</p>}</div>
  </AuthFrame>;
}
