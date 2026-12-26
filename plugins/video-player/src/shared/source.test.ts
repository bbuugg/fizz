/** 防回归：签名 URL 不影响格式识别，远端路径不能被当作可播放地址，本地 HLS 清单不伪装成单文件。 */
import { describe, expect, it } from 'vitest'
import { detectFormat, networkSource, localSource, liveEdge, formatTime } from './source'

describe('video sources', () => {
  it('uses path extensions, not query strings, with explicit format overriding detection', () => {
    expect(detectFormat('https://example.com/LIVE.M3U8?token=secret#part')).toBe('hls')
    expect(detectFormat('https://example.com/a.flv?filename=a.mp4')).toBe('flv')
    expect(detectFormat('https://example.com/play?format=.m3u8')).toBe('native')
    expect(detectFormat('blob:abc', 'C:\\movie.FLV')).toBe('flv')
    expect(networkSource('https://example.com/play', 'hls').format).toBe('hls')
    expect(networkSource('https://example.com/a.m3u8', 'native').format).toBe('native')
  })
  it('only permits absolute HTTP(S) URLs, without embedded credentials', () => {
    for (const url of ['javascript:alert(1)', 'file:///a.mp4', 'rtmp://host/live', '/a.mp4', 'blob:abc', 'https://u:p@example.com/a']) {
      expect(() => networkSource(url, 'auto')).toThrow()
    }
    expect(networkSource(' https://example.com/a.mp4?token=x ', 'auto').name).toBe('a.mp4')
    expect(networkSource('https://example.com/', 'auto').name).toBe('example.com')
  })
  it('rejects local playlists and preserves FLV file detection', () => {
    expect(() => localSource('blob:test', 'live.M3U8')).toThrow('localHls')
    expect(() => localSource('https://example.com/a', 'a.mp4')).toThrow()
    expect(localSource('blob:test', 'movie.flv').format).toBe('flv')
    expect(localSource('blob:test', 'movie.mp4').network).toBe(false)
  })
  it('uses the last seekable range for the live point, without negative targets', () => {
    expect(liveEdge({ length: 2, start: (i) => [0, 20][i], end: (i) => [10, 50][i] })).toBe(49)
    expect(liveEdge({ length: 1, start: () => 4.5, end: () => 5 })).toBe(4.5)
    expect(liveEdge({ length: 0, start: () => 0, end: () => 0 })).toBeNull()
  })
  it('formats unknown duration and hour-long videos safely', () => {
    expect(formatTime(Infinity)).toBe('--:--')
    expect(formatTime(NaN)).toBe('--:--')
    expect(formatTime(65)).toBe('1:05')
    expect(formatTime(3661)).toBe('1:01:01')
  })
})
