import * as THREE from 'three'

export interface Disposer {
  track<T extends { dispose(): void }>(item: T): T
  dispose(): void
}

export function createDisposer(): Disposer {
  const items = new Set<{ dispose(): void }>()
  return {
    track(item) {
      items.add(item)
      return item
    },
    dispose() {
      for (const item of items) item.dispose()
      items.clear()
    }
  }
}

export function standard(color: number, opts: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.62, metalness: 0.02, ...opts })
}
