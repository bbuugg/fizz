/** 工作区类型判据：容器型与远端互不串。 */
import { describe, expect, it } from 'vitest'
import { isContainerWorkspace, isRemoteWorkspace } from './workspace-types'

describe('isContainerWorkspace', () => {
  it('有 container 就是容器型项目，缺省 / null 都不是', () => {
    expect(isContainerWorkspace({ container: {} as never })).toBe(true)
    expect(isContainerWorkspace({})).toBe(false)
    expect(isContainerWorkspace(null)).toBe(false)
    expect(isContainerWorkspace(undefined)).toBe(false)
  })

  it('远端工作区不会被误判成容器型（两条判据互不串）', () => {
    const remoteOnly = { remote: { hostId: 'h' }, container: undefined }
    const containerOnly = { container: {} as never, remote: undefined }
    expect(isContainerWorkspace(remoteOnly)).toBe(false)
    expect(isRemoteWorkspace(containerOnly)).toBe(false)
  })
})

