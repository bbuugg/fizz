/**
 * 防回归：自动检测代理的来源优先级（环境变量 > 系统代理）、平台输出解析、凭据脱敏与失败回落。
 *
 * 全部通过注入命令输出测试，不起子进程、不读真实注册表 / 系统设置。
 */
import { describe, expect, it, vi } from 'vitest'
import {
  AUTO_PROXY_FAILED_MESSAGE,
  AUTO_PROXY_NOT_FOUND_MESSAGE,
  AUTO_PROXY_PAC_MESSAGE,
  detectAutoProxy,
  parseDetectedProxyUrl,
  parseGnomeProxyMode,
  parseMacProxySettings,
  parseWindowsProxySettings
} from './proxy-detect'

const WIN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'

describe('parseWindowsProxySettings', () => {
  it('解析单值地址与 override，过滤 <local>', () => {
    const output = [
      '    ProxyEnable    REG_DWORD    0x1',
      '    ProxyServer    REG_SZ    127.0.0.1:7890',
      '    ProxyOverride    REG_SZ    local;<local>'
    ].join('\r\n')
    expect(parseWindowsProxySettings(output)).toEqual({
      raw: 'http://127.0.0.1:7890',
      noProxy: 'local'
    })
  })

  it('多协议列表优先 http / https（CONNECT 隧道），只有 socks 时用 socks5', () => {
    const multi = [
      '    ProxyEnable    REG_DWORD    0x1',
      '    ProxyServer    REG_SZ    http=127.0.0.1:7890;https=127.0.0.1:7891;socks=127.0.0.1:1080'
    ].join('\n')
    expect(parseWindowsProxySettings(multi)).toMatchObject({ raw: 'http://127.0.0.1:7890' })
    const socksOnly = [
      '    ProxyEnable    REG_DWORD    0x1',
      '    ProxyServer    REG_SZ    socks=127.0.0.1:1080'
    ].join('\n')
    expect(parseWindowsProxySettings(socksOnly)).toMatchObject({ raw: 'socks5://127.0.0.1:1080' })
  })

  it('关闭代理时识别 PAC / 无代理', () => {
    expect(
      parseWindowsProxySettings(
        ['    ProxyEnable    REG_DWORD    0x0', '    AutoConfigURL    REG_SZ    http://pac/x.pac'].join('\n')
      )
    ).toEqual({ pac: true })
    expect(parseWindowsProxySettings('    ProxyEnable    REG_DWORD    0x0')).toBeNull()
  })
})

describe('parseMacProxySettings / parseGnomeProxyMode', () => {
  it('macOS：HTTP → HTTPS → SOCKS 顺序，自动配置识别为 PAC', () => {
    const socks = [
      'HTTPEnable : 0',
      'SOCKSEnable : 1',
      'SOCKSProxy : 127.0.0.1',
      'SOCKSPort : 1080'
    ].join('\n')
    expect(parseMacProxySettings(socks)).toEqual({ raw: 'socks5://127.0.0.1:1080', noProxy: '' })
    expect(parseMacProxySettings('ProxyAutoConfigEnable : 1')).toEqual({ pac: true })
    expect(parseMacProxySettings('HTTPEnable : 0')).toBeNull()
  })

  it('GNOME 模式解析', () => {
    expect(parseGnomeProxyMode("'manual'\n")).toBe('manual')
    expect(parseGnomeProxyMode("'auto'\n")).toBe('auto')
    expect(parseGnomeProxyMode("'none'\n")).toBe('none')
    expect(parseGnomeProxyMode('garbage')).toBe('none')
  })
})

describe('parseDetectedProxyUrl', () => {
  it('解析带凭据地址：server 不含凭据，账号密码单独解出', () => {
    expect(parseDetectedProxyUrl('http://alice:p%3Ass@127.0.0.1:7890')).toEqual({
      protocol: 'http',
      hostname: '127.0.0.1',
      port: 7890,
      server: 'http://127.0.0.1:7890',
      username: 'alice',
      password: 'p:ss'
    })
    expect(parseDetectedProxyUrl('socks5h://127.0.0.1:1080')).toMatchObject({
      protocol: 'socks5',
      server: 'socks5://127.0.0.1:1080'
    })
    expect(parseDetectedProxyUrl('')).toBeNull()
  })
})

describe('detectAutoProxy', () => {
  it('环境变量优先于系统代理；检测结果不带凭据，NO_PROXY 进入绕过清单', () => {
    const run = vi.fn(() => {
      throw new Error('不应查询系统代理')
    })
    const result = detectAutoProxy({
      env: { HTTPS_PROXY: 'http://alice:secret@127.0.0.1:7890', NO_PROXY: '.corp.local' },
      platform: 'win32',
      run
    })
    expect(run).not.toHaveBeenCalled()
    expect(result.resolved).toMatchObject({
      server: 'http://127.0.0.1:7890',
      username: 'alice',
      password: 'secret'
    })
    expect(result.resolved?.bypass).toEqual(['localhost', '127.0.0.1', '::1', '.corp.local'])
    expect(result.detection).toEqual({
      found: true,
      url: 'http://127.0.0.1:7890',
      source: 'env',
      message: ''
    })
  })

  it('无环境变量时读取系统代理（Windows）', () => {
    const run = vi.fn((command: string) => {
      expect(command).toBe('reg')
      return [
        '    ProxyEnable    REG_DWORD    0x1',
        '    ProxyServer    REG_SZ    127.0.0.1:7890'
      ].join('\n')
    })
    const result = detectAutoProxy({ env: {}, platform: 'win32', run })
    expect(run).toHaveBeenCalledWith('reg', ['query', WIN_KEY])
    expect(result.resolved?.server).toBe('http://127.0.0.1:7890')
    expect(result.detection).toEqual({
      found: true,
      url: 'http://127.0.0.1:7890',
      source: 'system',
      message: ''
    })
  })

  it('PAC / 查询失败 / 无代理都回落直连并给出可读说明', () => {
    const pac = detectAutoProxy({
      env: {},
      platform: 'win32',
      run: () => '    ProxyEnable    REG_DWORD    0x0\n    AutoConfigURL    REG_SZ    http://pac/x.pac'
    })
    expect(pac.resolved).toBeNull()
    expect(pac.detection).toMatchObject({ found: false, source: 'none', message: AUTO_PROXY_PAC_MESSAGE })

    const failed = detectAutoProxy({
      env: {},
      platform: 'darwin',
      run: () => {
        throw new Error('scutil missing')
      }
    })
    expect(failed.resolved).toBeNull()
    expect(failed.detection).toMatchObject({ found: false, message: AUTO_PROXY_FAILED_MESSAGE })

    const none = detectAutoProxy({
      env: {},
      platform: 'win32',
      run: () => '    ProxyEnable    REG_DWORD    0x0'
    })
    expect(none.resolved).toBeNull()
    expect(none.detection).toMatchObject({ found: false, message: AUTO_PROXY_NOT_FOUND_MESSAGE })
  })
})
