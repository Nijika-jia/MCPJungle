import { CopyButton } from "./CopyButton";
import type { DashboardEmptyState } from "@/lib/types";

const emptyStateTranslations: Record<
  string,
  Pick<DashboardEmptyState, "title" | "description">
> = {
  "No servers registered yet": {
    title: "尚未注册服务器",
    description: "点击“添加服务器”手动配置或导入 MCP 配置，随后即可查看其工具、提示词和资源。",
  },
  "No tools discovered yet": {
    title: "尚未发现工具",
    description: "MCPJungle 正在运行，但尚未从已注册的服务器发现工具。",
  },
  "No prompts discovered yet": {
    title: "尚未发现提示词",
    description: "已注册的服务器可以提供提示词模板，目前暂无可用模板。",
  },
  "No resources discovered yet": {
    title: "尚未发现资源",
    description: "已注册的服务器可以提供 MCP 资源，目前暂无可用资源。",
  },
  "No tool groups configured yet.": {
    title: "尚未配置工具组",
    description: "创建工具组，选择需要向客户端提供的 MCP 工具。",
  },
};

export function EmptyStateCard({ emptyState }: { emptyState: DashboardEmptyState }) {
  const translation = emptyStateTranslations[emptyState.title];

  return (
    <section className="panel empty-state">
      <div>
        <p className="panel-label">暂无内容</p>
        <h3>{translation?.title ?? emptyState.title}</h3>
        <p>{translation?.description ?? emptyState.description}</p>
      </div>
      {emptyState.commands && emptyState.commands.length > 0 ? (
        <div className="command-list">
          {emptyState.commands.map((command) => (
            <div className="command-chip" key={command}>
              <code>{command}</code>
              <CopyButton ariaLabel="复制命令" title="复制命令" value={command} />
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
