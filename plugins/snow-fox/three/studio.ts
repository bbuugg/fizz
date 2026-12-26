import * as THREE from 'three'
import { buildLoft, knotSpline, lerp } from './fur'
import { standard, type Disposer } from './palette'

export type Point = [number, number, number]
export type Studio = ReturnType<typeof createStudio>

/** 角色局部坐标：+Y 朝上，+Z 朝镜头。所有几何、贴图和材质归同一销毁器。 */
export function createStudio(disposer: Disposer) {
  const track = disposer.track.bind(disposer)
  const fabric = (color: number, roughness = .62, metalness = 0) => track(standard(color, { roughness, metalness }))
  const skin = fabric(0xffd7cb, .67)
  const gold = fabric(0xeeb15a, .26, .68)
  const silver = fabric(0xd7e6ff, .27, .52)
  const pearl = fabric(0xfffaff, .21, .08)
  const silk = track(new THREE.MeshPhysicalMaterial({ color: 0xf4f6ff, roughness: .55, sheen: .65, sheenColor: 0xe6edff }))
  const coral = fabric(0xff9e9b)
  const red = fabric(0xb52630)
  const sphere = track(new THREE.SphereGeometry(1, 18, 12))
  function group(parent: THREE.Object3D, p: Point = [0, 0, 0]) {
    const g = new THREE.Group()
    g.position.set(...p)
    parent.add(g)
    return g
  }
  function mesh(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material) {
    const m = new THREE.Mesh(track(geo), mat)
    parent.add(m)
    return m
  }
  function oval(parent: THREE.Object3D, mat: THREE.Material, p: Point, size: Point) {
    const m = new THREE.Mesh(sphere, mat)
    m.position.set(...p)
    m.scale.set(...size)
    parent.add(m)
    return m
  }
  function cord(parent: THREE.Object3D, mat: THREE.Material, radius: number, ...points: Point[]) {
    const path = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)))
    return mesh(parent, new THREE.TubeGeometry(path, points.length * 4, radius, 6), mat)
  }
  // 截面从上至下；中心线横移用于刘海、发束、袖口和裙摆，褶裥随下摆展开。
  function drape(parent: THREE.Object3D, mat: THREE.Material, top: number, bottom: number,
    widths: number[], depths: number[], xs = [0, 0], zs = [0, 0], folds = 0) {
    const white = new THREE.Color(0xffffff)
    return mesh(parent, buildLoft({
      uSegs: Math.max(14, widths.length * 4), vSegs: folds ? 64 : 24,
      point(u, a) {
        const pleat = 1 + folds * Math.cos(a * 12 + .65 * u) * u
        return [knotSpline(xs, u) + Math.sin(a) * knotSpline(widths, u) * pleat,
          lerp(top, bottom, u), knotSpline(zs, u) + Math.cos(a) * knotSpline(depths, u) * pleat]
      },
      color: () => white
    }), mat)
  }
  return { track, group, mesh, oval, cord, drape, fabric, skin, silk, coral, gold, silver, pearl, red }
}
