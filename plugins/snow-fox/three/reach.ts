import { Quaternion, Vector3 } from 'three'
import type { FoxModel } from './fox-model'

// 目标是掌心而不是指尖。胸部空间内解两段骨长，肘部向外下方弯曲。
export function createReach(model: FoxModel) {
  const down = new Vector3(0, -1, 0)
  const axis = new Vector3(), elbow = new Vector3(), wrist = new Vector3()
  const upper = new Quaternion(), lower = new Quaternion()
  return (i: number, target: Vector3, weight: number) => {
    const arm = model.arms[i], fore = model.forearms[i]
    const a = -fore.position.y, b = .211
    axis.subVectors(target, arm.position)
    const d = Math.min(a + b - .001, Math.max(.04, axis.length()))
    axis.normalize()
    const along = (a * a - b * b + d * d) / (2 * d)
    elbow.set(i ? .65 : -.65, -1, -.48)
    elbow.addScaledVector(axis, -elbow.dot(axis)).setLength(Math.sqrt(a * a - along * along))
    elbow.addScaledVector(axis, along)
    upper.setFromUnitVectors(down, wrist.copy(elbow).normalize())
    wrist.copy(axis).multiplyScalar(d).sub(elbow).applyQuaternion(lower.copy(upper).invert())
    lower.setFromUnitVectors(down, wrist.normalize())
    arm.quaternion.slerp(upper, weight)
    fore.quaternion.slerp(lower, weight)
    fore.scale.y += (1 - fore.scale.y) * weight
  }
}
