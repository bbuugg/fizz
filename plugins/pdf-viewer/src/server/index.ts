/**
 * PDF 预览插件的服务端入口。
 *
 * 预览完全在前端半完成：文件字节由宿主 `ctx.fetchWorkspaceFileUrl(path, workspaceId)`
 * 带鉴权拉成 blob URL（web / desktop 通用，远端工作区也走宿主的分片读取），这里不需要
 * 注册工具或 RPC，因此不挂任何服务、不占额外进程。
 */
export default {
  name: 'PDF 预览',
  apply() {}
}
