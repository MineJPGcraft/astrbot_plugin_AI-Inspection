import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Clock,
  FileText,
  FlaskConical,
  LogOut,
  Monitor,
  Moon,
  Settings,
  Shield,
  Sun,
} from "lucide-react";
import { api, type QQEntityRow } from "./api";
import { ConfigView } from "./components/ConfigView";
import { DashboardView } from "./components/DashboardView";
import { LogsView } from "./components/LogsView";
import { RecallsView } from "./components/RecallsView";
import { TesterView } from "./components/TesterView";

type PageKey = "dashboard" | "config" | "logs" | "recalls" | "tester";
type ThemePref = "light" | "dark" | "system";

const THEME_STORAGE_KEY = "ai_insp_theme";

function readInitialTheme(): ThemePref {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "light" || saved === "dark" || saved === "system") {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return "system";
}

function applyTheme(pref: ThemePref): void {
  const prefersDark =
    typeof window !== "undefined" &&
    window.matchMedia &&
    window.matchMedia("(prefers-color-scheme: dark)").matches;
  const resolved =
    pref === "system" ? (prefersDark ? "dark" : "light") : pref;
  document.documentElement.dataset.theme = resolved;
}

export default function App() {
  const [theme, setTheme] = useState<ThemePref>(readInitialTheme);
  const [authState, setAuthState] = useState<{
    loading: boolean;
    configured: boolean;
    authenticated: boolean;
  }>({ loading: true, configured: true, authenticated: false });
  const [password, setPassword] = useState("");
  const [loginErr, setLoginErr] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [page, setPage] = useState<PageKey>("dashboard");
  const [entities, setEntities] = useState<QQEntityRow[]>([]);
  const [entitiesLoading, setEntitiesLoading] = useState(false);

  const loadEntities = useCallback(async () => {
    setEntitiesLoading(true);
    try {
      const res = await api.getEntities();
      setEntities(res.items);
    } catch {
      // keep existing cached list on transient error
    } finally {
      setEntitiesLoading(false);
    }
  }, []);

  useEffect(() => {
    applyTheme(theme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore storage errors
    }

    if (theme !== "system" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = () => applyTheme("system");
    mq.addEventListener("change", listener);
    return () => mq.removeEventListener("change", listener);
  }, [theme]);

  const cycleTheme = () => {
    setTheme((prev) =>
      prev === "dark" ? "light" : prev === "light" ? "system" : "dark"
    );
  };

  const themeIcon =
    theme === "dark" ? (
      <Moon size={16} />
    ) : theme === "light" ? (
      <Sun size={16} />
    ) : (
      <Monitor size={16} />
    );

  const themeLabel =
    theme === "dark" ? "深色" : theme === "light" ? "浅色" : "跟随系统";

  const checkAuth = async () => {
    try {
      const res = await api.authMe();
      setAuthState({
        loading: false,
        configured: res.configured,
        authenticated: res.authenticated,
      });
    } catch {
      setAuthState({ loading: false, configured: true, authenticated: false });
    }
  };

  useEffect(() => {
    void checkAuth();
  }, []);

  useEffect(() => {
    if (authState.authenticated) {
      void loadEntities();
    } else {
      setEntities([]);
    }
  }, [authState.authenticated, loadEntities]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginErr("");
    setSubmitting(true);
    try {
      await api.login(password);
      setPassword("");
      await checkAuth();
    } catch (err) {
      setLoginErr(err instanceof Error ? err.message : "登录失败");
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = async () => {
    await api.logout().catch(() => undefined);
    setAuthState((prev) => ({ ...prev, authenticated: false }));
  };

  if (authState.loading) {
    return (
      <div className="login-wrap">
        <div className="text-muted">正在加载控制台...</div>
      </div>
    );
  }

  if (!authState.authenticated) {
    return (
      <div className="login-wrap">
        <button
          type="button"
          className="btn btn-sm login-theme-btn"
          onClick={cycleTheme}
          title={`切换主题（当前：${themeLabel}）`}
        >
          {themeIcon}
          <span>{themeLabel}</span>
        </button>

        <form className="login-card" onSubmit={handleLogin}>
          <div className="row" style={{ marginBottom: 16 }}>
            <div className="brand-icon">
              <Shield size={20} />
            </div>
            <div>
              <div className="brand-title">AI 群消息审核控制台</div>
              <div className="brand-sub">Cloudflare Workers + D1 独立版</div>
            </div>
          </div>

          {!authState.configured && (
            <div className="alert alert-err">
              尚未配置 <code>ADMIN_PASSWORD</code> Secret，请先执行{" "}
              <code>wrangler secret put ADMIN_PASSWORD</code>。
            </div>
          )}
          {loginErr && <div className="alert alert-err">{loginErr}</div>}

          <div className="field">
            <label htmlFor="admin-password">管理员密码</label>
            <input
              id="admin-password"
              type="password"
              className="input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="输入 ADMIN_PASSWORD"
              autoFocus
            />
          </div>
          <button
            type="submit"
            className="btn btn-primary"
            style={{ width: "100%" }}
            disabled={submitting || !password}
          >
            {submitting ? "登录中..." : "登录控制台"}
          </button>
        </form>
      </div>
    );
  }

  const navItems: Array<{
    key: PageKey;
    label: string;
    shortLabel: string;
    icon: React.ReactNode;
  }> = [
    {
      key: "dashboard",
      label: "概览看板",
      shortLabel: "概览",
      icon: <Activity size={17} />,
    },
    {
      key: "config",
      label: "审核配置",
      shortLabel: "配置",
      icon: <Settings size={17} />,
    },
    {
      key: "logs",
      label: "审计日志",
      shortLabel: "日志",
      icon: <FileText size={17} />,
    },
    {
      key: "recalls",
      label: "撤回队列",
      shortLabel: "队列",
      icon: <Clock size={17} />,
    },
    {
      key: "tester",
      label: "在线测试",
      shortLabel: "测试",
      icon: <FlaskConical size={17} />,
    },
  ];

  return (
    <div className="layout">
      {/* Desktop Sidebar */}
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-icon">
            <Shield size={19} />
          </div>
          <div>
            <div className="brand-title">AI-Inspection</div>
            <div className="brand-sub">QQ 官机独立审核</div>
          </div>
        </div>

        {navItems.map((item) => (
          <button
            key={item.key}
            className={`nav-btn ${page === item.key ? "active" : ""}`}
            onClick={() => setPage(item.key)}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        ))}

        <div className="sidebar-footer">
          <div className="theme-segmented" role="group" aria-label="主题切换">
            <button
              type="button"
              className={`theme-seg-btn ${theme === "light" ? "active" : ""}`}
              onClick={() => setTheme("light")}
              title="浅色模式"
            >
              <Sun size={13} />
              <span>浅色</span>
            </button>
            <button
              type="button"
              className={`theme-seg-btn ${theme === "dark" ? "active" : ""}`}
              onClick={() => setTheme("dark")}
              title="深色模式"
            >
              <Moon size={13} />
              <span>深色</span>
            </button>
            <button
              type="button"
              className={`theme-seg-btn ${theme === "system" ? "active" : ""}`}
              onClick={() => setTheme("system")}
              title="跟随系统"
            >
              <Monitor size={13} />
              <span>自动</span>
            </button>
          </div>
          <button className="nav-btn" onClick={handleLogout}>
            <LogOut size={16} />
            <span>退出登录</span>
          </button>
        </div>
      </aside>

      {/* Mobile Top Bar */}
      <header className="mobile-header">
        <div className="row" style={{ gap: 8 }}>
          <div className="brand-icon" style={{ width: 30, height: 30 }}>
            <Shield size={16} />
          </div>
          <div>
            <div className="brand-title" style={{ fontSize: 14 }}>
              AI-Inspection
            </div>
            <div className="brand-sub">
              {navItems.find((n) => n.key === page)?.label}
            </div>
          </div>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <button
            type="button"
            className="btn btn-icon"
            onClick={cycleTheme}
            aria-label={`切换主题（当前：${themeLabel}）`}
            title={`当前：${themeLabel}（点击切换）`}
          >
            {themeIcon}
          </button>
          <button
            type="button"
            className="btn btn-icon"
            onClick={handleLogout}
            aria-label="退出登录"
            title="退出登录"
          >
            <LogOut size={16} />
          </button>
        </div>
      </header>

      <main className="main">
        {page === "dashboard" && <DashboardView entities={entities} />}
        {page === "config" && (
          <ConfigView
            entities={entities}
            entitiesLoading={entitiesLoading}
            onRefreshEntities={loadEntities}
          />
        )}
        {page === "logs" && <LogsView entities={entities} />}
        {page === "recalls" && <RecallsView entities={entities} />}
        {page === "tester" && <TesterView entities={entities} />}
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="mobile-bottom-nav" aria-label="主导航">
        {navItems.map((item) => (
          <button
            key={item.key}
            className={`mobile-nav-btn ${page === item.key ? "active" : ""}`}
            onClick={() => setPage(item.key)}
          >
            {item.icon}
            <span>{item.shortLabel}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
