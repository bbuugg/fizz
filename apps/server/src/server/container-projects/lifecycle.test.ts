/** 防回归：镜像构建 / 健康探测中停止必须收场；旧启动不能复活或卡住下一次 start。全程 mock。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  dockerVersion: vi.fn(), listContainers: vi.fn(), inspectContainer: vi.fn(),
  createContainer: vi.fn(), startContainer: vi.fn(), stopContainer: vi.fn(), removeContainer: vi.fn(),
  containerLogs: vi.fn(), image: vi.fn(), fetch: vi.fn(),
  workspace: { id: 'ws', path: '/workspace', container: { slug: 'demo', image: 'node' } }
}))
vi.mock('../state', () => ({
  domain: {
    getWorkspace: () => mocks.workspace,
    listWorkspaces: () => [mocks.workspace],
    getContainerPublicSettings: () => ({ domains: [], publicIp: '' }),
    getPrefs: () => ({})
  }, markDirty: vi.fn()
}))
vi.mock('../projects', () => ({ ProjectServiceError: Error }))
vi.mock('../lib/docker', () => ({
  dockerVersion: mocks.dockerVersion, listContainers: mocks.listContainers,
  inspectContainer: mocks.inspectContainer, createContainer: mocks.createContainer,
  startContainer: mocks.startContainer, stopContainer: mocks.stopContainer,
  removeContainer: mocks.removeContainer, containerLogs: mocks.containerLogs,
  dockerUnavailableReason: () => undefined, noteDockerFailure: vi.fn(),
  isDockerConnectionError: () => false, findRepoRoot: () => '/repo', toDockerPath: (path: string) => path
}))
vi.mock('../lib/ports', () => ({ allocateHostPort: async () => 41001 }))
vi.mock('./root', () => ({
  CONTAINER_PROJECT_LABEL: 'fizz.container-project', CONTAINER_SPEC_LABEL: 'fizz.container-spec',
  containerNameOf: (slug: string) => `fizz-proj-${slug}`, projectDirOf: () => '/workspace'
}))
vi.mock('./skill-mounts', () => ({ skillMountKey: () => '', skillMountsOf: () => [] }))
vi.mock('./image', () => ({
  ensureContainerImage: mocks.image, containerImageTag: () => 'fizz/agent-node:latest',
  containerProjectImageBuildLog: () => [], imageOutOfDate: async () => false
}))

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail })
  return { promise, resolve, reject }
}

let lifecycle: typeof import('./lifecycle')
beforeEach(async () => {
  vi.resetModules()
  vi.resetAllMocks()
  vi.useFakeTimers()
  vi.stubGlobal('fetch', mocks.fetch)
  mocks.dockerVersion.mockResolvedValue('28')
  mocks.listContainers.mockResolvedValue([])
  mocks.inspectContainer.mockResolvedValue(null)
  mocks.createContainer.mockResolvedValue('id')
  mocks.startContainer.mockResolvedValue(undefined)
  mocks.stopContainer.mockResolvedValue(undefined)
  mocks.removeContainer.mockResolvedValue(undefined)
  mocks.containerLogs.mockResolvedValue('')
  mocks.image.mockResolvedValue(undefined)
  mocks.fetch.mockImplementation(async () => Response.json({ ok: true }))
  lifecycle = await import('./lifecycle')
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

async function flush() { await vi.advanceTimersByTimeAsync(0) }
async function state() { return (await lifecycle.containerProjectsSnapshot()).projects[0]?.state }
function runningContainer() {
  mocks.listContainers.mockResolvedValue([{
    name: 'fizz-proj-demo', running: true, labels: { 'fizz.container-project': 'demo' }, ports: new Map([[8080, 41001]])
  }])
}

describe('容器启动取消与重试', () => {
  it('首次镜像构建完成后继续创建、启动并等健康响应，清掉启动态', async () => {
    const build = deferred<void>()
    mocks.image.mockReturnValueOnce(build.promise)
    mocks.startContainer.mockImplementationOnce(async () => { runningContainer() })
    const starting = lifecycle.startContainerProject('ws')
    await flush()
    expect(mocks.createContainer).not.toHaveBeenCalled()
    expect(await state()).toBe('starting')
    build.resolve()
    expect(await starting).toMatchObject({ port: 41001, health: { ok: true } })
    expect(mocks.createContainer).toHaveBeenCalledTimes(1)
    expect(mocks.startContainer).toHaveBeenCalledTimes(1)
    expect(await state()).toBe('running')
  })

  it('构建失败后释放合并 Promise，重试不再复用失败结果', async () => {
    mocks.image.mockRejectedValueOnce(new Error('build failed'))
    expect(await lifecycle.startContainerProject('ws')).toEqual({})
    expect(await state()).toBe('error')
    mocks.startContainer.mockImplementationOnce(async () => { runningContainer() })
    expect(await lifecycle.startContainerProject('ws')).toMatchObject({ port: 41001 })
    expect(await state()).toBe('running')
  })

  it('构建共享镜像时停止立即释放启动，构建晚到也不会创建容器；之后可重试', async () => {
    const build = deferred<void>()
    mocks.image.mockReturnValueOnce(build.promise)
    let firstDone = false
    const first = lifecycle.startContainerProject('ws').then(() => { firstDone = true })
    await flush()
    expect(mocks.image).toHaveBeenCalledTimes(1)
    expect(await state()).toBe('starting')
    await lifecycle.stopContainerProject('ws')
    await flush()
    expect(firstDone).toBe(true)
    expect(await state()).toBe('stopped')
    build.resolve()
    await flush()
    expect(mocks.createContainer).not.toHaveBeenCalled()
    runningContainer()
    expect(await lifecycle.startContainerProject('ws')).toMatchObject({ port: 41001 })
    await first
  })

  it('健康请求挂起时停止会取消探测，重启不复用旧 Promise', async () => {
    runningContainer()
    mocks.fetch.mockImplementationOnce((_url: string, options: RequestInit) =>
      new Promise((_resolve, reject) => options.signal?.addEventListener('abort', () => reject(options.signal?.reason), { once: true })))
    let done = false
    const first = lifecycle.startContainerProject('ws').then(() => { done = true })
    await flush()
    await lifecycle.stopContainerProject('ws')
    await flush()
    expect(done).toBe(true)
    expect(mocks.fetch.mock.calls[0]?.[1].signal.aborted).toBe(true)
    expect(await lifecycle.startContainerProject('ws')).toMatchObject({ port: 41001 })
    await first
  })

  it('create 返回撞名之前已经停止，不得继续删容器和再次 create', async () => {
    const create = deferred<string>()
    mocks.createContainer.mockReturnValueOnce(create.promise)
    const first = lifecycle.startContainerProject('ws')
    await flush()
    const stopping = lifecycle.stopContainerProject('ws')
    create.reject({ statusCode: 409 })
    await stopping
    expect(await first).toEqual({})
    expect(mocks.createContainer).toHaveBeenCalledTimes(1)
    expect(mocks.removeContainer).not.toHaveBeenCalled()
    expect(mocks.startContainer).not.toHaveBeenCalled()
  })

  it('正在执行 docker start 时停止先等该请求收场，再 stop；并发重试等停止结束', async () => {
    const dockerStart = deferred<void>()
    mocks.startContainer.mockReturnValueOnce(dockerStart.promise)
    const first = lifecycle.startContainerProject('ws')
    await flush()
    expect(mocks.startContainer).toHaveBeenCalledTimes(1)
    const stopping = lifecycle.stopContainerProject('ws')
    const restarting = lifecycle.startContainerProject('ws')
    await flush()
    expect(mocks.stopContainer).not.toHaveBeenCalled()
    runningContainer()
    dockerStart.resolve()
    await stopping
    expect(await first).toEqual({})
    expect(await restarting).toMatchObject({ port: 41001 })
    expect(mocks.stopContainer).toHaveBeenCalledTimes(1)
    expect(mocks.containerLogs).not.toHaveBeenCalled()
  })
})
