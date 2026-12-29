import { $, app, actions, esc, icon, btn, dl, tag, tabs, sub, empty, titlebar, popup, close, toast, download, save, api, binary, go, opt, today } from './core.js'

function inline(text) {
  return esc(text).replace(/\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*|`([^`]+)`/g, (_, name, url, bold, code) => {
    if (bold) return `<strong>${bold}</strong>`
    if (code) return `<code>${code}</code>`
    if (/^https:\/\//.test(url)) return `<a href="${url}" target="_blank" rel="noopener noreferrer">${name} ↗</a>`
    const doc = app.lib.docs.find((item) => item.filename === url.split('#')[0].split('/').at(-1))
    return doc ? `<button class="link" data-act="doc" data-id="${doc.id}">${name}</button>` : name
  })
}
export function markup(text) {
  let html = ''
  let table = false
  let code = false
  for (const line of String(text).replaceAll('\r', '').split('\n')) {
    if (table && !line.startsWith('|')) { html += '</table></div>'; table = false }
    if (line.startsWith('```')) { html += code ? '</pre>' : '<pre>'; code = !code; continue }
    if (code) { html += esc(line) + '\n'; continue }
    const picture = line.match(/^!\[([^\]]*)\]\(([^)]+\.(?:png|jpe?g))\)$/i)
    const image = picture && app.lib.docs.find((doc) => doc.filename === picture[2])
    if (image) { html += `<figure><img class="inlinefig" loading="lazy" alt="${esc(picture[1])}" src="/asset/${image.id}?project=${esc(app.project)}"><figcaption>${esc(picture[1])}</figcaption></figure>`; continue }
    if (line.startsWith('|')) {
      if (line.includes('-') && /^\|[\s\-:|]+$/.test(line)) continue
      const cell = table ? 'td' : 'th'
      if (!table) { html += '<div class="tablebox"><table>'; table = true }
      html += `<tr>${line.replace(/^\||\|$/g, '').split('|').map((value) => `<${cell}>${inline(value)}</${cell}>`).join('')}</tr>`
      continue
    }
    if (!line.trim()) continue
    const heading = line.match(/^(#+) (.*)/)
    const element = heading ? (heading[1].length <= 2 ? 'h2' : 'h3') : 'p'
    html += `<${element}>${inline(heading ? heading[2] : line.replace(/^- /, '• '))}</${element}>`
  }
  return html + (table ? '</table></div>' : '') + (code ? '</pre>' : '')
}

let group = '参考文献'
let chapter = '0'
let preview = false
const cache = new Map()
window.addEventListener('desk-library', () => { cache.clear() })
const findDoc = (id) => app.lib.docs.find((doc) => doc.id === id)
const size = (bytes) => bytes > 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.ceil(bytes / 1024))} KB`
function documentCard(doc) {
  const ico = doc.ext === 'pptx' ? 'Presentation' : doc.ext === 'pdf' ? 'FileChartColumn' : ['png', 'jpg', 'jpeg'].includes(doc.ext) ? 'Image' : 'FileText'
  return `<div class="docrow"><button data-act="doc" data-id="${doc.id}"><span class="fileico ${doc.ext}">${icon(ico, 21)}</span><div><b>${esc(doc.title)}</b><small>${tag(app.state.title, 'mint')}${doc.group}　·　${doc.ext.toUpperCase()}　·　${size(doc.size)}</small></div></button><div class="tools">${dl(doc.id, '下载', 'textbtn')}${btn('removeDoc', '删除', 'Trash2', 'textbtn danger', doc.id)}</div></div>`
}
function references() {
  const rows = Object.entries(app.state.references)
  return `<section class="panel refpanel"><div class="row wrap"><div><h2>参考文献</h2><p class="hint">按项目登记题录、核验状态和备注。正文使用 [@引用键] 引用。</p></div>${btn('editRef', '新增文献', 'Plus', 'btn primary')}</div>${rows.length ? rows.map(([key, ref], index) => `<article class="reading"><span class="refindex">${String(index + 1).padStart(2, '0')}</span><div><div class="row wrap">${tag(key)}${tag(ref.status, ref.status === '已核对全文' || ref.status === 'BibTeX 已确认' ? 'mint' : 'amber')}${ref.topic ? tag(ref.topic) : ''}</div><h3>${esc(ref.title)}</h3>${ref.link && /^https:\/\//.test(ref.link) ? `<a class="textbtn" href="${esc(ref.link)}" target="_blank" rel="noopener noreferrer">打开链接 ↗</a>` : ''}<p class="refuse">${esc(ref.note || '尚未填写核验备注')}</p><small>${esc(ref.date || '未记录核验日期')}</small><div class="links">${btn('citeRef', '复制引用键', 'Copy', 'textbtn', key)}${btn('editRef', '编辑', 'Pencil', 'textbtn', key)}</div></div></article>`).join('') : empty('还没有登记参考文献', 'BookOpen')}</section>`
}
export function library() {
  const options = Object.fromEntries(['参考文献', ...app.catalog.groups].map((name) => [name, name]))
  const nav = `<nav class="shelves" aria-label="项目资料分类">${tabs(options, group, 'group')}</nav>`
  if (group === '参考文献') return nav + references()
  const docs = app.lib.docs.filter((doc) => doc.group === group)
  const category = { 计划: '计划', 论文: '论文', 实验: '实验', 汇报: '组会', 其他: '资料' }[group] || '查新'
  const notes = app.state.notes.filter((note) => note.category === category).map((note) => btn('readNote', `${esc(note.title)}<small>${esc(note.updated)}</small>`, 'NotebookPen', 'shelfnote', note.id)).join('')
  return `${nav}<section class="panel">${titlebar(group, btn('shelfNote', '新增笔记', 'Plus', 'btn', category))}<label class="drop">${icon('FileUp', 26)}<b>从本机选择文件导入</b><small>导入到当前项目 · ${group} · 单文件不超过 16 MiB</small><input id="libraryFile" type="file" accept="${app.catalog.extensions.join(',')}" aria-label="导入项目资料"></label><p class="hint">支持 Markdown、文本、PDF、Word、PowerPoint、图片、CSV、BibTeX 和 LaTeX。文件复制到本机用户数据目录，原文件位置不会被读取或跟踪。</p><div class="doclist">${docs.map(documentCard).join('') + notes || empty(`本项目还没有${group}资料`)}</div>${group === '论文' ? `<div class="tools foot">${go('writing', '论文撰写', 'SquarePen')}</div>` : ''}</section>`
}
export async function readDoc(id) {
  const key = `${app.project}:${id}`
  if (!cache.has(key)) {
    const response = await fetch(`/asset/${id}?project=${encodeURIComponent(app.project)}`)
    if (!response.ok) throw Error('资料暂不可用')
    cache.set(key, await response.text())
  }
  return cache.get(key)
}
async function doc(id) {
  const item = findDoc(id)
  if (!item) return toast('此项目未找到资料')
  if (!['md', 'txt', 'csv', 'bib', 'tex'].includes(item.ext)) {
    popup(esc(item.title), `<p class="caption">${esc(item.filename)}</p><code class="path">SHA-256　${esc(item.sha256)}</code><div class="tools">${dl(id, '下载文件', 'btn primary')}${item.ext === 'pdf' ? `<a href="/asset/${id}?project=${esc(app.project)}" target="_blank" rel="noopener" class="btn">打开 PDF</a>` : ''}</div>`)
    return
  }
  const raw = await readDoc(id)
  popup(esc(item.title), `<div class="row wrap"><small>${tag(app.state.title, 'mint')}${esc(item.filename)}</small><div class="tools">${btn('docNote', '写笔记', 'NotebookPen', 'btn', id)}${dl(id, '下载原文')}</div></div><article class="prose">${item.ext === 'md' ? markup(raw) : `<pre>${esc(raw)}</pre>`}</article>`, 'reader')
}

const chapters = () => ({ 0: { title: '中文摘要', guide: app.state.question || '概括研究问题、方法、主要结果与结论。' }, ...app.lib.guides })
let draftTimer
let dirty = false
const draftText = () => app.state.draft[chapter] ?? ''
export const activeChapter = () => chapter
export function writing() {
  const plan = chapters()
  const current = plan[chapter]
  const images = app.lib.docs.filter((doc) => ['png', 'jpg', 'jpeg'].includes(doc.ext))
  return `${sub(esc(app.state.title), `${btn('preflight', '导出前终检', 'ClipboardCheck')}${btn('review', '审阅核对表', 'ListChecks')}${btn('manuscript', '下载 Markdown', 'Download')}${btn('pack', '导出 Word + LaTeX', 'Package', 'btn primary')}`)}<div class="writer"><div class="panel index">${titlebar('论文目录')}${Object.entries(plan).map(([index, item]) => btn('chapter', `<span>${index === '0' ? '摘' : index}</span><div>${esc(item.title)}</div>${app.state.draft[index]?.trim() ? icon('PenLine', 14) : ''}`, '', chapter === index ? 'selected' : '', index)).join('')}</div><section class="panel editor">${titlebar(`${chapter === '0' ? '' : `第 ${chapter} 节　`}${current.title}`, tabs({ edit: '编辑', preview: '预览' }, preview ? 'preview' : 'edit', 'preview'))}<details ${!draftText() ? 'open' : ''}><summary>本节写作提纲</summary><div class="prose">${markup(current.guide)}</div></details><div class="links">${!preview ? btn('insertNote', '插入笔记', 'NotebookPen', 'textbtn') : ''}${!preview && images.length ? btn('chooseImage', '插入图片', 'Image', 'textbtn') : ''}${btn('discuss', '讨论选段', 'Discussion', 'textbtn', chapter)}</div>${preview ? `<article class="prose paper">${markup(draftText()) || empty('还没有正文')}</article>` : `<textarea id="draft" placeholder="在此撰写正文，支持 Markdown 标题、加粗、表格和项目图片。" aria-label="本节正文">${esc(draftText())}</textarea>`}<div class="row"><small id="saved">${draftText().length} 字符 · 本机自动保存</small><div class="tools">${btn('draftDownload', '下载本节', 'FileDown', 'textbtn')}${preview ? '' : btn('saveDraft', '保存', 'Save')}</div></div></section></div>`
}
export async function flush() {
  clearTimeout(draftTimer)
  if (!dirty || !$('#draft')) return
  const text = $('#draft').value
  const key = chapter
  try {
    await save((state) => { state.draft[key] = text })
    if ($('#draft')?.value === text && chapter === key) {
      dirty = false
      $('#saved').textContent = `${text.length} 字符 · 已保存到本机`
    }
  } catch (error) {
    if ($('#saved')) $('#saved').textContent = '未保存 · 请下载本节保留修改'
    throw error
  }
}
document.addEventListener('input', (event) => {
  if (event.target.id === 'draft') {
    dirty = true
    $('#saved').textContent = `${event.target.value.length} 字符 · 等待保存`
    clearTimeout(draftTimer)
    draftTimer = setTimeout(() => flush().catch((error) => toast(error.message)), 700)
  }
})
window.addEventListener('beforeunload', (event) => { if (dirty) { event.preventDefault(); event.returnValue = '' } })
async function insert(text) {
  const field = $('#draft')
  if (!field) return
  const at = field.selectionEnd
  field.setRangeText(`${at ? '\n\n' : ''}${text}\n\n`, at, at, 'end')
  dirty = true
  close()
  field.focus()
  await flush()
  toast('已插入本节')
}
export async function textForExport() {
  await flush()
  const body = Object.entries(chapters()).map(([index, item]) => `## ${index === '0' ? '' : `${index}　`}${item.title}\n\n${app.state.draft[index] || ''}`).join('\n\n')
  return `# ${app.state.title}\n\n${body}`
}
Object.assign(actions, {
  doc,
  group(id) { group = id; app.render() },
  shelfNote(category) { actions.note('', null, { category }) },
  async refreshDocs() {
    app.catalog = await api('library')
    app.select(app.project)
    cache.clear()
    window.dispatchEvent(new Event('desk-library'))
  },
  async removeDoc(id) {
    const item = findDoc(id)
    if (!item || !confirm(`确认从当前项目移除「${item.title}」？此操作不会删除原始文件。`)) return
    await api('library/delete', { project: app.project, id })
    await actions.refreshDocs()
    app.render()
    toast('资料已移除')
  },
  docNote(id) {
    const item = findDoc(id)
    actions.note('', null, { title: item.title, body: `资料来源　${item.filename}\n项目　${app.state.title}\nSHA-256　${item.sha256}\n\n`, category: '资料' })
  },
  editRef(id) {
    const ref = app.state.references[id] || { title: '', link: '', status: '仅记录题录', date: '', note: '', topic: '' }
    popup(id ? '编辑参考文献' : '新增参考文献', `<form id="refForm"><div class="line"><label>引用键<input id="refKey" maxlength="60" required pattern="[A-Za-z][A-Za-z0-9_\\-]*" value="${esc(id)}" ${id ? 'readonly' : ''} placeholder="例如 Author2026"></label><label>主题<input id="refTopic" maxlength="200" value="${esc(ref.topic)}"></label></div><label>题名<textarea id="refTitle" required rows="3" maxlength="2000">${esc(ref.title)}</textarea></label><label>DOI 或 https 链接<input id="refLink" maxlength="2000" value="${esc(ref.link)}" placeholder="https://doi.org/…"></label><div class="line"><label>核验状态<select id="refStatus">${opt(Object.fromEntries(['仅记录题录', '已核对摘要', '已核对全文', 'BibTeX 已确认'].map((name) => [name, name])), ref.status)}</select></label><label>核验日期<input id="refDate" type="date" value="${esc(ref.date)}"></label></div><label>核验备注<textarea id="refNote" rows="5" maxlength="10000">${esc(ref.note)}</textarea></label><div class="row foot">${id ? btn('deleteRef', '删除', 'Trash2', 'textbtn danger', id) : '<span></span>'}<button class="btn primary">保存文献</button></div></form>`)
    $('#refForm').onsubmit = async (event) => {
      event.preventDefault()
      const key = $('#refKey').value.trim()
      const value = { title: $('#refTitle').value.trim(), link: $('#refLink').value.trim(), status: $('#refStatus').value, date: $('#refDate').value, note: $('#refNote').value, topic: $('#refTopic').value.trim() }
      if (!/^[A-Za-z][A-Za-z0-9_-]{0,59}$/.test(key) || !value.title) return toast('请填写有效的引用键与题名')
      await save((state) => { state.references[key] = value })
      close(); app.render(); toast('参考文献已保存')
    }
  },
  async deleteRef(id) {
    if (!confirm(`删除文献 ${id} 的登记信息？`)) return
    await save((state) => { delete state.references[id] })
    close(); app.render()
  },
  async citeRef(id) {
    await navigator.clipboard.writeText(`[@${id}]`)
    toast('已复制引用键')
  },
  async chapter(id) {
    await flush(); chapter = id; preview = false; app.navigate('writing'); app.render()
  },
  async preview(id) { await flush(); preview = id === 'preview'; app.render() },
  insertNote() {
    popup('插入笔记到本节', app.state.notes.map((note) => btn('useNote', `<div>${esc(note.title)}</div>`, 'NotebookPen', 'match', note.id)).join('') || empty('请先创建研究笔记'))
  },
  useNote(id) { return insert(app.state.notes.find((note) => note.id === id).body) },
  chooseImage() {
    popup('插入项目图片', app.lib.docs.filter((doc) => ['png', 'jpg', 'jpeg'].includes(doc.ext)).map((doc) => btn('insertImage', esc(doc.title), 'Image', 'match', doc.id)).join(''))
  },
  insertImage(id) { return insert(`![图注](${findDoc(id).filename})`) },
  async manuscript() { download(`${app.project}-manuscript.md`, await textForExport()) },
  async pack(id, element) {
    element.disabled = true
    try { await binary('export', { project: app.project, text: await textForExport() }, `${app.project}-review.zip`); toast('已导出 Word、LaTeX、参考文献和终检报告') } finally { element.disabled = false }
  },
  async preflight() {
    const result = await api('preflight', { project: app.project, text: await textForExport() })
    popup('导出前终检', `<p class="hint">自动检查只提醒，不修改正文。导出包会附带同一份报告。</p><pre>${esc(result.report)}</pre><div class="tools foot">${btn('review', '打开审阅核对表', 'ListChecks', 'btn primary')}${btn('close', '关闭')}</div>`, 'reader')
  },
  review() {
    const items = app.catalog.review
    popup('审阅核对表', `<form id="reviewForm"><p class="hint">勾选状态和备注随项目保存。</p>${items.map((name, index) => { const row = app.state.review[name] || {}; return `<section class="softbox"><label><input type="checkbox" name="done-${index}" ${row.done ? 'checked' : ''}> ${name}</label><textarea name="note-${index}" rows="2" maxlength="5000" placeholder="记录审阅意见与处理情况">${esc(row.note)}</textarea></section>` }).join('')}<div class="tools foot"><button class="btn primary">保存核对表</button></div></form>`, 'reader')
    $('#reviewForm').onsubmit = async (event) => {
      event.preventDefault()
      const values = new FormData(event.target)
      await save((state) => {
        items.forEach((name, index) => { state.review[name] = { done: values.has(`done-${index}`), note: String(values.get(`note-${index}`) || '') } })
      })
      close(); toast('审阅核对表已保存')
    }
  },
  draftDownload() { download(`${app.project}-section-${chapter}.md`, $('#draft')?.value ?? draftText()) },
  async saveDraft() { await flush(); toast('正文已保存') },
})
document.addEventListener('change', async (event) => {
  if (event.target.id !== 'libraryFile') return
  const file = event.target.files[0]
  event.target.value = ''
  if (!file) return
  try {
    if (file.size > app.catalog.maxFile) throw Error('单个文件不能超过 16 MiB')
    await api(`library/upload?project=${encodeURIComponent(app.project)}&group=${encodeURIComponent(group)}&filename=${encodeURIComponent(file.name)}`, file)
    await actions.refreshDocs()
    app.render()
    toast('资料已导入当前项目')
  } catch (error) { toast(error.message) }
})
