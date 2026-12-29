import { archives } from './local.js'
import { privatePanel } from './private.js'
import { $, app, actions, esc, btn, tag, sub, empty, titlebar, popup, close, api } from './core.js'

export function management() {
  if (app.catalog.remote) return sub('已通过私网连接主机。设备授权、完整备份、历史版本与退出服务仅在主机上操作。')
  const projects = Object.values(app.workspace.projects)
  const tasks = projects.reduce((sum, project) => sum + project.tasks.length, 0)
  const notes = projects.reduce((sum, project) => sum + project.notes.length, 0)
  const files = Object.values(app.catalog.projects || {}).reduce((sum, rows) => sum + rows.length, 0)
  return `${app.catalog.private ? '<section class="panel" id="privateAccess"></section>' : ''}${archives()}${sub('科研台数据保存在本机用户目录。备份与设备授权仅主机可管理。', btn('exit', '退出服务', 'Power'))}<section class="panel">${titlebar('研究记录', tag(`版本 ${app.workspace.revision}`, 'mint'))}<p class="caption">包含 ${projects.length} 个项目、${tasks} 项任务、${notes} 篇笔记和 ${files} 个导入文件。每次保存保留旧版工作区，最多 30 份。</p><code class="path">${esc(app.catalog.storage)}</code><div class="links">${btn('history', '历史版本', 'Clock3')}</div></section>`
}
export function attachManage() {
  if ($('#privateAccess')) privatePanel()
}
Object.assign(actions, {
  async history() {
    const rows = await api('backups')
    popup('历史版本', rows.map((row) => `<div class="docrow"><span>版本 ${Number(row.name.slice(9, -5))} · ${new Date(1000 * row.time).toLocaleString('zh-CN')}</span><a class="textbtn" href="/backup/${row.name}" download>下载快照</a></div>`).join('') || empty('还没有历史版本'))
  },
  exit() {
    popup('退出本地服务', `<p>已保存的内容将保留。下次启动程序可再次打开科研台。</p><div class="tools foot">${btn('close', '取消')}${btn('quit', '退出服务', 'Power', 'btn danger')}</div>`)
  },
  async quit() {
    await api('exit', {})
    close()
    document.body.innerHTML = '<div class="loading">本地服务已关闭，可以关闭此页面。</div>'
  },
})
