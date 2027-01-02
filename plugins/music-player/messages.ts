const en = {
  '音乐播放器': 'Music player', '音频播放器': 'Audio player', '添加音乐': 'Add music', '选择本机音频': 'Choose local audio',
  '更换文件': 'Change file', '仅在本机播放，不上传文件': 'Played locally. No uploads.',
  '音频仅在本机播放，不会上传。': 'Audio stays on this device. No uploads.', '播放': 'Play', '暂停': 'Pause',
  '上一首': 'Previous', '下一首': 'Next', '后退 10 秒': 'Back 10 seconds', '前进 10 秒': 'Forward 10 seconds',
  '单曲循环': 'Loop track', '播放速度': 'Playback speed', '播放进度': 'Playback position', '音量': 'Volume',
  '静音': 'Mute', '取消静音': 'Unmute', '实时波形': 'Live waveform', '波形不可用': 'Waveform unavailable',
  '播放中': 'Playing', '已暂停': 'Paused', '已结束': 'Ended', '待播放': 'Ready',
  '无法播放此音频，请尝试其他文件。': 'Cannot play this audio. Try another file.',
  '无法播放，请检查文件或浏览器对该格式的支持。': 'Cannot play audio. Check the file and browser codec support.',
  '音频详情': 'Audio details', '来源': 'Source', '本机文件': 'Local file', '文件预览': 'File preview',
  '文件': 'File', '格式': 'Format', '大小': 'Size', '时长': 'Duration', '平均码率（估算）': 'Estimated bitrate',
  '采样率': 'Sample rate', '声道': 'Channels', '位深': 'Bit depth', '专辑': 'Album', '艺术家': 'Artist',
  '清空列表': 'Clear queue', '播放队列': 'Queue'
}
export const messages = { zh: Object.fromEntries(Object.keys(en).map(key => [key, key])), en }

export type Translate = (key: keyof typeof en) => string
