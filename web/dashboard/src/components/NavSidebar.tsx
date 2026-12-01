import type { AppSection } from "@/lib/types";

const items: Array<{ key: AppSection; label: string }> = [
  { key: "servers", label: "服务器" },
  { key: "tools", label: "工具" },
  { key: "tool_groups", label: "工具组" },
  { key: "prompts", label: "提示词" },
  { key: "resources", label: "资源" },
  { key: "diagnostics", label: "系统信息" },
];

export function NavSidebar({
  active,
  onSelect,
  logoUrl,
}: {
  active: AppSection;
  onSelect: (section: AppSection) => void;
  logoUrl: string;
}) {
  return (
    <aside className="sidebar">
      <div className="brand-lockup">
        <img alt="MCPJungle 标志" className="brand-logo" src={logoUrl} />
        <div className="brand-title-row">
          <p className="brand-title">MCPJungle</p>
          <span className="brand-beta" title="控制台界面仍处于测试阶段">
            测试版
          </span>
        </div>
      </div>
      <nav className="nav-list" aria-label="控制台导航">
        {items.map((item) => (
          <button
            className={`nav-item ${active === item.key ? "is-active" : ""}`}
            key={item.key}
            onClick={() => onSelect(item.key)}
            type="button"
          >
            {item.label}
          </button>
        ))}
      </nav>
      <a
        className="sidebar-link"
        href="https://github.com/mcpjungle/MCPJungle/issues"
        rel="noopener noreferrer"
        target="_blank"
      >
        <svg aria-hidden="true" fill="none" height="16" viewBox="0 0 16 16" width="16">
          <path
            d="M8 2.25a2 2 0 0 0-2 2v.6a3.5 3.5 0 0 0-1.75 3.03v.62l-.94.94a.75.75 0 0 0 .53 1.28h8.32a.75.75 0 0 0 .53-1.28l-.94-.94v-.62A3.5 3.5 0 0 0 10 4.85v-.6a2 2 0 0 0-2-2Z"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.2"
          />
          <path
            d="M6.5 11.75a1.5 1.5 0 0 0 3 0"
            stroke="currentColor"
            strokeLinecap="round"
            strokeWidth="1.2"
          />
        </svg>
        <span>反馈问题</span>
      </a>
      <a
        aria-label="打开 MCPJungle 文档"
        className="sidebar-link"
        href="https://docs.mcpjungle.com/"
        rel="noopener noreferrer"
        target="_blank"
        title="打开 MCPJungle 文档"
      >
        <svg aria-hidden="true" fill="none" height="16" viewBox="0 0 16 16" width="16">
          <path
            d="M4 2.75h6.25A1.75 1.75 0 0 1 12 4.5v8.25a.5.5 0 0 1-.78.41A3.25 3.25 0 0 0 9.5 12.5H4.75A1.75 1.75 0 0 1 3 10.75V3.75A1 1 0 0 1 4 2.75Z"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.2"
          />
          <path
            d="M5.25 5h4.5M5.25 7h4.5M5.25 9h2.75"
            stroke="currentColor"
            strokeLinecap="round"
            strokeWidth="1.2"
          />
        </svg>
        <span>文档</span>
      </a>
    </aside>
  );
}
