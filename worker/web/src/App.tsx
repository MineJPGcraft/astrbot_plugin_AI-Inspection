import React, { useEffect, useState } from "react";
import {
  Activity,
  Clock,
  FileText,
  FlaskConical,
  LogOut,
  Settings,
  Shield,
} from "lucide-react";
import { api } from "./api";
import { ConfigView } from "./components/ConfigView";
import { DashboardView } from "./components/DashboardView";
import { LogsView } from "./components/LogsView";
import { RecallsView } from "./components/RecallsView";
import { TesterView } from "./components/TesterView";

type PageKey = "dashboard" | "config" | "logs" | "recalls" | "tester";

export default function App() {
  const [authState, setAuthState] = useState<{
    loading: boolean;
    configured: boolean;
    authenticated: boolean;
  }>({ loading: true, configured: true, authenticated: false });
  const [password, setPassword] = useState("");
  const [loginErr, setLoginErr] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [page, setPage] = useState<PageKey>("dashboard");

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
        <div className="muted">正在加载控制台...</div>
      </div>
    );
  }

  if (!authState.authenticated) {
    return (
      <div className="login-wrap">
        <form className="login-card" onSubmit={handleLogin}>
          <div className="row" style={{ marginBottom: 14 }}>
            <Shield size={24} color="#5b8cff" />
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
            style={{ width: "100%", justifyContent: "center" }}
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
    icon: React.ReactNode;
  }> = [
    { key: "dashboard", label: "概览看板", icon: <Activity size={16} /> },
    { key: "config", label: "审核配置", icon: <Settings size={16} /> },
    { key: "logs", label: "审计日志", icon: <FileText size={16} /> },
    { key: "recalls", label: "撤回队列", icon: <Clock size={16} /> },
    { key: "tester", label: "在线测试", icon: <FlaskConical size={16} /> },
  ];

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">
          <Shield size={22} color="#5b8cff" />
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
          <button className="nav-btn" onClick={handleLogout}>
            <LogOut size={16} />
            <span>退出登录</span>
          </button>
        </div>
      </aside>

      <main className="main">
        {page === "dashboard" && <DashboardView />}
        {page === "config" && <ConfigView />}
        {page === "logs" && <LogsView />}
        {page === "recalls" && <RecallsView />}
        {page === "tester" && <TesterView />}
      </main>
    </div>
  );
}
