import { Quaternion, Vector3, type Object3D } from 'three'

/** 在世界空间用实际臂长解肘点；不缩放骨骼，超出范围时只伸直到极限。 */
export function createArmIK(upper: Object3D, lower: Object3D, hand: Object3D) {
  const shoulder = new Vector3(), elbow = new Vector3(), wrist = new Vector3()
  const axis = new Vector3(), pole = new Vector3(), to = new Vector3(), from = new Vector3()
  const parent = new Quaternion(), delta = new Quaternion(), rest = new Quaternion()
  function aim(joint: Object3D, child: Object3D, goal: Vector3, weight: number) {
    joint.getWorldPosition(from)
    to.subVectors(goal, from).normalize()
    from.subVectors(child.getWorldPosition(wrist), from).normalize()
    joint.parent!.getWorldQuaternion(parent)
    delta.setFromUnitVectors(from, to).multiply(parent).multiply(joint.quaternion)
    rest.copy(parent).invert().multiply(delta)
    joint.quaternion.slerp(rest, weight)
  }
  return (goal: Vector3, outward: Vector3, weight: number) => {
    if (weight <= 0) return
    upper.getWorldPosition(shoulder)
    lower.getWorldPosition(elbow)
    hand.getWorldPosition(wrist)
    const a = shoulder.distanceTo(elbow), b = elbow.distanceTo(wrist)
    axis.subVectors(goal, shoulder)
    if (Math.min(a, b, axis.length()) < .0001) return
    const distance = Math.min(a + b - .00001, Math.max(Math.abs(a - b) + .00001, axis.length()))
    axis.normalize()
    const along = (a*a - b*b + distance*distance) / (2*distance)
    pole.copy(outward).addScaledVector(axis, -outward.dot(axis))
    if (pole.lengthSq() < 1e-8) pole.set(0, 0, 1).cross(axis)
    elbow.copy(shoulder).addScaledVector(axis, along).add(pole.setLength(Math.sqrt(Math.max(0, a*a - along*along))))
    aim(upper, lower, elbow, weight)
    aim(lower, hand, goal, weight)
  }
}
