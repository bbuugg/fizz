/** 登录验证码（滑块）挑战与应答类型。 */

/* ────────────────────────────── 登录验证码（滑块） ────────────────────────────── */

/** 验证码种类。目前只有滑块；留着判别字段是为了将来能并存点选 / 算术。 */
export type CaptchaKind = 'slider'

/**
 * 服务端签发的公开挑战数据（`GET /api/auth/captcha` 的 `challenge`）。
 *
 * ⚠️ 刻意**不含答案**：`targetX` 只在服务端内存里，前端能拿到的只有图片像素。答案永不
 * 下发 —— 用 SVG 下发时缺口坐标会以数字形式躺在响应文本里，三行正则就能抠出来。
 */
export interface CaptchaChallenge {
  kind: CaptchaKind
  /** 挑战标识，提交校验时原样回传 */
  id: string
  /** 背景图（PNG data URL） */
  background: string
  /** 拼图块图（PNG data URL，透明底） */
  piece: string
  /** 背景逻辑宽高（px） */
  width: number
  height: number
  /** 拼图块（含右侧凸起）逻辑宽高（px） */
  pieceWidth: number
  pieceHeight: number
  /** 拼图块顶边 y（px），拖动时固定不变 */
  pieceY: number
  /** 拼图块左边可拖动的最大值（px）：答案 x ∈ [0, maxX] */
  maxX: number
}

/** 一次拖动轨迹采样。 */
export interface CaptchaTrackPoint {
  /** 当时的位置（逻辑 px） */
  x: number
  /** 相对第一次按下时刻的毫秒数 */
  t: number
}

/** 用户提交的答案（滑块）。 */
export interface CaptchaAnswer {
  /** 拼图块最终左边 x（逻辑 px） */
  x: number
  /** 从按下到松开的耗时（ms）。服务端以 track 末点的 t 为准，此字段仅作冗余 */
  elapsedMs?: number
  /** 拖动轨迹采样。服务端强制校验，不带轨迹一律拒绝 */
  track: CaptchaTrackPoint[]
}

/**
 * `GET /api/auth/captcha` 的响应。
 *
 * `enabled: false` = 服务端当前不要求验证码（鉴权未启用或显式关了），前端直接跳过弹窗。
 */
export interface CaptchaIssueResponse {
  enabled: boolean
  /** 仅在 `enabled: true` 时存在 */
  challenge?: CaptchaChallenge
}

/** `POST /api/auth/captcha/verify` 的响应：通过时带一次性票据，登录时原样回传。 */
export interface CaptchaVerifyResponse {
  ok: boolean
  /** 通过时签发的一次性票据（短时效、用一次即作废） */
  passToken?: string
  /** 失败时可直接展示的文案 */
  error?: string
}
