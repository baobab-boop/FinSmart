"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { BarChart3, BookOpen, ChevronDown, CircleUser, Ellipsis, LayoutDashboard, List, LogOut, Tag, Target, Wallet } from "lucide-react";
import { api, ApiError, type User } from "./data";
import { Brand, Button, Status, SuccessIcon } from "./components";

type Session = { user: User | null; setUser: (user: User | null) => void; toast: (message: string) => void };
const SessionContext = createContext<Session | null>(null);
export function useSession() { return useContext(SessionContext)!; }
export function useUser() { return useSession().user!; }

const nav = [
  { path: "/", title: "Главная", icon: LayoutDashboard }, { path: "/transactions", title: "Операции", icon: List },
  { path: "/offers", title: "Скидки", icon: Tag }, { path: "/goals", title: "Цели", icon: Target },
];
const extras = [
  { path: "/limits", title: "Лимиты", icon: Wallet }, { path: "/report", title: "Отчёт", icon: BarChart3 },
  { path: "/learn", title: "Обучение", icon: BookOpen },
];

export function Shell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [menu, setMenu] = useState<"more" | "user" | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const navRef = useRef<HTMLElement>(null);
  const load = () => {
    setError("");
    api<User>("/me").then(setUser).catch(error => {
      if (error instanceof ApiError && error.status === 401) setUser(null);
      else setError(error.message);
    }).finally(() => setReady(true));
  };
  useEffect(() => { load(); }, []);
  useEffect(() => {
    const expire = () => { setUser(null); router.replace("/login"); };
    window.addEventListener("finsmart:expired", expire);
    return () => window.removeEventListener("finsmart:expired", expire);
  }, [router]);
  useEffect(() => {
    if (!message) return;
    const timeout = window.setTimeout(() => setMessage(""), 4500);
    return () => window.clearTimeout(timeout);
  }, [message]);
  useEffect(() => {
    const close = (event: PointerEvent) => { if (!navRef.current?.contains(event.target as Node)) setMenu(null); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setMenu(null); };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", escape); };
  }, []);
  const isPublic = ["/login", "/register", "/forgot-password", "/reset-password"].includes(path);
  const destination = !ready || error ? "" : !user && !isPublic ? "/login"
    : user && !user.onboardingDone && path !== "/onboarding" && !isPublic ? "/onboarding"
      : user?.onboardingDone && path === "/onboarding" ? "/" : "";
  useEffect(() => { if (destination) router.replace(destination); }, [destination, router]);
  const active = (url: string) => url === "/" ? path === "/" : path === url || path.startsWith(url + "/");
  async function logout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try { await api("/auth/logout", "POST"); setUser(null); setMenu(null); router.replace("/login"); }
    catch { setMessage("Не удалось выйти. Повторите попытку."); }
    finally { setLoggingOut(false); }
  }
  const context = { user, setUser, toast: setMessage };
  if (error && !isPublic) return <div className="center-state"><Status error={error} retry={load}/></div>;
  if (!isPublic && (!ready || destination || !user)) return <div className="startup"><Brand/><span className="spinner"/></div>;
  if (isPublic || path === "/onboarding") return <SessionContext.Provider value={context}>{children}</SessionContext.Provider>;
  return <SessionContext.Provider value={context}>
    <header className="topbar" ref={navRef}><nav className="nav" aria-label="Основная навигация">
      <Link className="logo-link" href="/" aria-label="ФинСмарт, главная" onClick={() => setMenu(null)}><Brand/></Link>
      <div className="nav-items">{nav.map(({ path, title, icon: Icon }) =>
        <Link className={active(path) ? "active" : ""} aria-current={active(path) ? "page" : undefined} href={path} key={path} onClick={() => setMenu(null)}><Icon size={17}/>{title}</Link>)}
        <div className="popover"><button className={extras.some(item => active(item.path)) ? "active" : ""} aria-expanded={menu === "more"} onClick={() => setMenu(menu === "more" ? null : "more")}><Ellipsis size={18}/>Ещё<ChevronDown size={14}/></button>
          {menu === "more" && <div className="dropdown">{extras.map(({ path, title, icon: Icon }) =>
            <Link href={path} key={path} onClick={() => setMenu(null)}><Icon size={17}/>{title}</Link>)}</div>}</div>
      </div>
      <div className="nav-user popover"><button className="user-trigger" aria-label="Меню пользователя" aria-expanded={menu === "user"} onClick={() => setMenu(menu === "user" ? null : "user")}>
        <span className="avatar">{user?.displayName.trim().slice(0, 1).toUpperCase() || "Ф"}</span><span>{user?.displayName}</span><ChevronDown size={14}/></button>
        {menu === "user" && <div className="dropdown right"><Link href="/profile" onClick={() => setMenu(null)}><CircleUser size={17}/>Профиль</Link>
          <button type="button" onClick={logout} disabled={loggingOut}><LogOut size={17}/>{loggingOut ? "Выходим…" : "Выйти"}</button></div>}</div>
    </nav></header>
    <main className="workspace">{user?.demo && <aside className="demo-strip">Деморежим <span>·</span> Вымышленные операции и предложения<Link href="/register">Создать свой аккаунт</Link></aside>}{children}</main>
    {message && <div className="toast" role="status"><SuccessIcon/>{message}<Button kind="ghost" onClick={() => setMessage("")}>Закрыть</Button></div>}
  </SessionContext.Provider>;
}
