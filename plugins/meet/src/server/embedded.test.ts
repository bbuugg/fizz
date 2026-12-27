/**
 * 防回归：内置信令必须把房间密码透传给 MeetingHub，否则带密码创建的房间会变成公开房间。
 */
import { describe, expect, it } from 'vitest'
import { buildRoomConnectionQuery } from './embedded'

describe('内置信令连接参数', () => {
  it('透传 room / name / password，并正确解码 URL 编码', () => {
    const query = buildRoomConnectionQuery(
      new URL('http://localhost/ws?room=r1&name=%E6%B5%8B%20%E8%AF%95&password=p%40ss%20%26%201')
    )
    expect(query).toEqual({ room: 'r1', name: '测 试', password: 'p@ss & 1' })
  })

  it('不带密码时 password 为空串，不会给房间加密', () => {
    expect(buildRoomConnectionQuery(new URL('http://localhost/ws?room=r1&name=A'))).toEqual({
      room: 'r1',
      name: 'A',
      password: ''
    })
  })
})
