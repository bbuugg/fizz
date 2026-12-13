/** 防回归：无 Git 信息时第三行不留空；只用会话自身的模型/Agent，不冒充全局默认模型。 */
import { describe, expect, it } from "vitest";
import { conversationModelName, conversationRowMeta } from "./conversation-row-meta";

const models = [
  { id: "other", models: [{ id: "same-id", name: "错误网关的模型" }] },
  { id: "bound", models: [{ id: "same-id", name: "会话绑定的模型" }] },
];
const base = {
  conversation: { backend: "builtin" as const, configId: "bound", modelId: "same-id" },
  models,
  acpAgents: [{ id: "agent", name: "Claude Code" }],
  gitLine: null,
  t: (key: string) => key,
};

describe("conversationRowMeta", () => {
  it("有分支优先显示分支并保持等宽", () => {
    expect(conversationRowMeta({ ...base, gitLine: { text: "main", mono: true } }))
      .toEqual({ kind: "git", text: "main", mono: true });
  });

  it("已有的 Git 状态说明也保持不变", () => {
    expect(conversationRowMeta({ ...base, gitLine: { text: "分离头指针", mono: false } }).text)
      .toBe("分离头指针");
  });

  it("无 Git 信息时按会话绑定的配置查显示名，不跨网关匹配同名 id", () => {
    expect(conversationRowMeta(base))
      .toEqual({ kind: "model", text: "会话绑定的模型", mono: false });
  });

  it("配置或模型已删除时仍用会话保存的模型 id", () => {
    expect(conversationModelName(base.conversation, [])).toBe("same-id");
    expect(conversationModelName({ ...base.conversation, modelId: "removed" }, models)).toBe("removed");
  });

  it.each([undefined, "", "   "])("未绑定模型时显示内置 Agent，不取配置第一项：%s", (modelId) => {
    expect(conversationRowMeta({ ...base, conversation: { ...base.conversation, modelId } }))
      .toEqual({ kind: "agent", text: "内置 Agent", mono: false });
  });

  it("ACP 的模型 id 不借用内置模型别名", () => {
    expect(conversationRowMeta({ ...base, conversation: { ...base.conversation, backend: "acp" } }))
      .toEqual({ kind: "model", text: "same-id", mono: false });
  });

  it("ACP 模型未知时显示绑定的 Agent 名称，不写默认模型", () => {
    expect(conversationRowMeta({ ...base, conversation: { backend: "acp", configId: "agent" } }))
      .toEqual({ kind: "agent", text: "Claude Code", mono: false });
  });

  it("ACP Agent 已删除时回落为会话类型", () => {
    expect(conversationRowMeta({ ...base, conversation: { backend: "acp", configId: "deleted" } }).text)
      .toBe("外部 Agent（ACP）");
  });
});
