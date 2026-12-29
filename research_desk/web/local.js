import { $, app, actions, api, binary, btn, esc, popup, close, toast, tag } from './core.js'

let archive
let receipt
export function archives() {
  const { outside, root, source } = app.catalog.isolation
  return `<section class="panel"><h2>完整备份与恢复</h2><p class="caption">备份包含全部项目记录、参考文献、审阅核对表和已导入资料。恢复前先校验 ZIP 结构与逐文件 SHA-256，并预览差异。</p>${tag(outside ? '个人数据在源码目录外' : '请核对目录隔离', outside ? 'mint' : 'amber')}<code class="path">数据目录　${esc(root)}</code><code class="path">程序目录　${esc(source)}</code><div class="links">${btn('archiveDownload', '下载完整备份 ZIP', 'Package', 'btn primary')}${btn('pickArchive', '校验与恢复', 'RotateCcw')}</div><input type="file" id="restoreZip" hidden accept=".zip"><div id="archiveResult"></div></section>`
}
Object.assign(actions, {
  async archiveDownload(id, element) {
    element.disabled = true
    try { await binary('backup', {}, `research-desk-backup-r${app.workspace.revision}.zip`); toast('完整备份已导出') } finally { element.disabled = false }
  },
  pickArchive() { $('#restoreZip').click() },
  async applyArchive() {
    if (!receipt || !archive) return
    app.workspace = await api(`restore?confirm=yes&rev=${receipt.revision}&digest=${receipt.sha256}`, archive)
    app.catalog = await api('library')
    app.select(app.project)
    archive = receipt = null
    close()
    app.render()
    toast('已恢复全部项目与导入资料')
  },
})
document.addEventListener('change', async (event) => {
  if (event.target.id !== 'restoreZip') return
  const file = event.target.files[0]
  event.target.value = ''
  if (!file) return
  try {
    const result = await api('preview', file)
    receipt = result
    archive = file
    popup('恢复前核对', `<p class="caption">版本与内部清单一致。请对照备份来源，恢复将替换当前全部项目与导入资料。</p><code class="path">${esc(result.sha256)}</code><p>新增 ${result.added} 条　覆盖 ${result.changed} 条　移除 ${result.removed} 条　·　资料文件 ${result.files} 个</p><div class="tools foot">${btn('close', '取消')}${btn('applyArchive', '确认恢复', 'RotateCcw', 'btn danger')}</div>`)
  } catch (error) { toast(error.message) }
})
