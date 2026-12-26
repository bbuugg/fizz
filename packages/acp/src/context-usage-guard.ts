/**
 * ACP `usage_update` 过滤：防止 Claude 等 agent 在轮中发来的瞬时 0 / 骤降占位帧把上下文圆环闪成 0。
 *
 * 规则：
 * - `used <= 0` / 非法 `size` 直接丢弃（空会话不需要画 0% 圆环）；
 * - 同一窗口下突然掉到上次确认值的 5% 以下时先压住，等下一帧确认：
 *   - 下一帧仍然显著偏低 → 视为真实下降（如 compact），接受当前值；
 *   - 下一帧回升 → 丢弃可疑帧，接受回升值；
 * - 窗口大小变化（切换模型 / 新会话）不做骤降判断，直接接受。
 *
 * 基线挂在常驻的 ACP entry 上跨轮保留：新一轮开头 Claude 发的 0 / 小占位值会被挡掉；
 * 新建 / session/load / 进程重建时由调用方 `reset()`。
 */

export interface AcpContextUsageSnapshot {
  used: number
  size: number
}

const DROP_RATIO = 0.05;
const CONFIRM_RATIO = 0.2;

export class AcpContextUsageGuard {
  private last: AcpContextUsageSnapshot | null = null;
  private pending: AcpContextUsageSnapshot | null = null;

  reset(): void {
    this.last = null;
    this.pending = null;
  }

  /** 返回 true 表示这一帧可以对外发出 */
  accept(usage: AcpContextUsageSnapshot): boolean {
    const { used, size } = usage;
    if (
      !Number.isFinite(used) ||
      !Number.isFinite(size) ||
      used <= 0 ||
      size <= 0
    ) {
      return false;
    }

    const last = this.last;
    if (!last) {
      this.last = { used, size };
      this.pending = null;
      return true;
    }

    if (size !== last.size) {
      this.last = { used, size };
      this.pending = null;
      return true;
    }

    if (this.pending) {
      if (used < last.used * CONFIRM_RATIO) {
        // 连续两帧都显著偏低：确认为真实下降（如 compact）
        this.last = { used, size };
        this.pending = null;
        return true;
      }
      // 回升到正常范围：之前那帧是瞬时占位，丢弃并接受当前值
      this.pending = null;
      this.last = { used, size };
      return true;
    }

    if (used < last.used * DROP_RATIO) {
      this.pending = { used, size };
      return false;
    }

    this.last = { used, size };
    return true;
  }
}
