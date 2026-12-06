/**
 * 「上次用过的模型」：最近一次**显式选过**（模型下拉里点一下）或**真正发出去**的目标
 * （backend + configId + modelId）。
 *
 * 两个写入点：`setChatTarget`（选中即记，选完就关页面 / 切标签也算数）与发一轮
 * （`run-loop`，兜住「恢复的会话没走下拉、直接接着发」那种情况）。只记成一条 ——
 * 「最近一次」就够用了，多开一整套按后端的记录只会让用户猜不到下次会预选哪个。
 *
 * 只落 localStorage（客户端偏好，与主题 / 权限档同一套约定）：每个浏览器记住自己的
 * 习惯，刷新 / 重开都在，跨设备不共享。**新会话**（空白页）预选时用它 ——
 * 校验不过（配置 / agent 被删、模型下架）就什么都不选，界面显示「选择模型」。
 *
 * 已打开的会话记的是它自己的模型（`<项目>/.fizz/conversation/<会话 id>/config.json`），
 * 与这里互不影响。
 */
import type { AgentBackend } from '@fizz/contracts/types'

const LAST_TARGET_KEY = 'fizz.web.lastTarget'

export interface LastTarget {
  backend: AgentBackend
  configId: string
  modelId?: string
}

/** 读上次使用的目标；没存过 / 存坏了 / 字段不全 → null（调用方回退现有逻辑） */
export function loadLastTarget(): LastTarget | null {
  try {
    const raw = localStorage.getItem(LAST_TARGET_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as LastTarget | null
    if (!parsed || typeof parsed.configId !== 'string' || !parsed.configId) return null
    // 旧版本的取值可能还留在 localStorage 里：只认 acp，其余按内置后端读
    if (parsed.backend !== 'acp' && parsed.backend !== 'builtin') return null
    return parsed.backend === 'acp' ? parsed : { ...parsed, backend: 'builtin' }
  } catch {
    return null
  }
}

export function saveLastTarget(target: LastTarget): void {
  try {
    localStorage.setItem(LAST_TARGET_KEY, JSON.stringify(target))
  } catch {
    // 只是一个预选偏好，存不了就算了
  }
}

/**
 * 记一次目标（`ChatTarget` 的 `configId` 是可选的，这里顺手把「没选具体配置」挡掉）。
 *
 * 收成一个函数是为了让**两个写入点用同一套字段裁剪**：多带了 `acpModes` 之类的字段
 * 存进去，读回来既占地方又容易和 `LastTarget` 的形状漂开。
 */
export function rememberTarget(
  target: { backend: AgentBackend; configId?: string; modelId?: string } | null | undefined
): void {
  if (!target?.configId) return
  saveLastTarget({
    backend: target.backend,
    configId: target.configId,
    ...(target.modelId ? { modelId: target.modelId } : {}),
  })
}
