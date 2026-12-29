import { select, title, projects, alternate, available } from './projects.js'
import { progress } from './progress.js'
import './discussion.js'
import { $, app, actions, esc, icon, btn, ib, go, tag, empty, popup, close, toast, api, handleError } from './core.js'
import { library, writing, flush, readDoc } from './materials.js'
import { tasks, tasksMini, notes } from './work.js'
import { management, attachManage } from './tools.js'

const pages = {
  projects: ['项目总览', 'LayoutDashboard', projects],
  home: ['研究概览', 'Microscope', alternate],
  progress: ['项目进度', 'ChartColumn', progress],
  tasks: ['研究任务', 'ClipboardList', tasks],
  notes: ['研究笔记', 'NotebookPen', notes],
  library: ['项目资料', 'LibraryBig', library],
  writing: ['论文撰写', 'SquarePen', writing],
  manage: ['数据管理', 'Database', management],
}
function projectSwitch() {
  return `<select id="chooseProject" aria-label="切换项目">${Object.entries(app.workspace.projects).map(([key, project]) => `<option value="${esc(key)}" ${app.project === key ? 'selected' : ''}>${esc(project.title)}</option>`).join('')}</select>`
}
document.addEventListener('change', (event) => {
  if (event.target.id === 'chooseProject') actions.project(event.target.value).catch(handleError)
})
function sidebar() {
  const groups = [['我的工作区', 'projects'], ['当前项目', 'home', 'progress', 'tasks', 'notes'], ['研究与写作', 'library', 'writing']]
  const link = (key) => `<a href="#${key}" class="navlink ${app.page === key ? 'active' : ''}" ${app.page === key ? 'aria-current="page"' : ''}>${icon(pages[key][1], 19)}${pages[key][0]}${key === 'tasks' ? `<span id="count">${app.state.tasks.filter((task) => !task.done).length}</span>` : ''}</a>`
  $('#side').innerHTML = `<a class="brand" href="#projects"><img src="/mark.svg" alt="">我的科研台</a><nav>${groups.map(([label, ...items]) => `<div class="group">${label}</div>${items[0] === 'home' ? projectSwitch() : ''}${items.map(link).join('')}`).join('')}</nav><div class="sidebottom">${link('manage')}<div class="profile"><span class="avatar">研</span><div><b>本地研究工作区</b><small><i></i>${app.catalog.remote ? '私网连接' : '仅本机存储'}</small></div></div></div>`
}
function render() {
  sidebar()
  document.body.classList.toggle('at-hub', app.page === 'projects')
  const page = pages[app.page]
  document.title = `${page[0]} · 我的科研台`
  $('#bar').innerHTML = `<div class="tools">${ib('sidebar', 'PanelLeft', '', '展开或收起侧栏')}<span class="divider"></span><b>${app.page === 'projects' ? '科研台' : app.page === 'manage' ? '数据管理' : `${esc(title())}　/　${page[0]}`}</b></div><div class="tools">${btn('discuss', '科研对话', 'Discussion', 'btn discuss')}${btn('search', '<span>搜索科研台</span><kbd>Ctrl K</kbd>', 'Search', 'searchbtn')}${btn(app.page === 'projects' ? 'newProject' : 'create', '<span>新建</span>', 'Plus', 'btn primary', '', '新建')}</div>`
  $('#main').innerHTML = page[2]()
  if (app.page === 'manage') attachManage()
}
async function route() {
  const hash = location.hash.slice(1)
  if (app.page === 'writing') await flush()
  app.page = Object.hasOwn(pages, hash) && available(hash) ? hash : 'projects'
  document.body.classList.remove('mobilemenu')
  if ($('#modal').open) close()
  render()
  window.scrollTo(0, 0)
}
app.navigate = (id) => {
  if (location.hash === '#' + id) route().catch(handleError)
  else location.hash = id
}
app.render = render
let corpus
window.addEventListener('desk-library', () => { corpus = null })
function search() {
  popup('搜索科研台', `<div class="query">${icon('Search')}<input autofocus id="query" aria-label="搜索" placeholder="查找项目、资料、文献、任务和笔记…" autocomplete="off"><kbd>Esc</kbd></div><div id="matches"></div>`, 'searchmodal')
  const quick = [
    ...Object.entries(app.workspace.projects).map(([id, project]) => ['project', id, 'FolderOpen', project.title, '项目', project.question]),
    ...Object.entries(pages).map(([id, [name, ico]]) => ['go', id, ico, name, '页面']),
    ...app.state.tasks.map((task) => ['task', task.id, 'ClipboardList', task.title, '任务', task.body]),
    ...app.state.notes.map((note) => ['readNote', note.id, 'NotebookPen', note.title, '笔记', note.body]),
    ...Object.entries(app.state.references).map(([key, ref]) => ['editRef', key, 'BookOpen', ref.title, '文献', `${ref.topic} ${ref.note}`]),
    ...app.lib.docs.map((doc) => ['doc', doc.id, 'FileText', doc.title, doc.group, doc.filename]),
    ...Object.entries(app.state.draft).map(([id, body]) => ['chapter', id, 'SquarePen', app.lib.guides[id]?.title || '摘要', '草稿', body]),
  ]
  const input = $('#query')
  function match() {
    if (!$('#matches')) return
    const query = input.value.toLowerCase().trim()
    const list = quick.map(([act, id, ico, name, label, body]) => {
      const content = (body || '') + (act === 'doc' ? corpus?.[id] || '' : '')
      const index = content.toLowerCase().indexOf(query)
      const first = name.toLowerCase().includes(query)
      if (!first && index < 0) return null
      const detail = !first ? content.slice(Math.max(0, index - 28), index + 48) : ''
      return { first, html: btn(act, `<div><b>${esc(name)}</b>${detail ? `<small>${esc(detail)}</small>` : ''}</div>${tag(label)}`, ico, 'match', id) }
    }).filter(Boolean).sort((a, b) => Number(b.first) - Number(a.first))
    $('#matches').innerHTML = list.slice(0, query ? 48 : 9).map((item) => item.html).join('') || empty('没有找到相关记录', 'Search')
  }
  input.oninput = match
  input.onkeydown = (event) => { if (event.key === 'Enter') $('.match')?.click() }
  match()
  if (!corpus) Promise.all(app.lib.docs.filter((doc) => ['md', 'txt'].includes(doc.ext) && doc.size <= 2000000).map(async (doc) => [doc.id, await readDoc(doc.id)])).then((entries) => {
    corpus = Object.fromEntries(entries)
    if (input === $('#query')) match()
  }).catch(handleError)
}
Object.assign(actions, {
  sidebar() {
    const small = matchMedia('(max-width: 900px)').matches
    document.body.classList.toggle(small ? 'mobilemenu' : 'collapsed')
  },
  search,
  create() {
    popup('新建', btn('task', '<div><b>研究任务</b><small>跟踪研究、实验和写作进度</small></div>', 'ClipboardList', 'match') + btn('note', '<div><b>研究笔记</b><small>记录想法、问题和讨论结论</small></div>', 'NotebookPen', 'match'))
  },
})
document.addEventListener('click', async (event) => {
  const element = event.target.closest('[data-act]')
  if (event.target.closest('.navlink,.brand')) document.body.classList.remove('mobilemenu')
  if (!element) return
  try { await actions[element.dataset.act](element.dataset.id, element) } catch (error) { handleError(error); console.error(error) }
})
document.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); if (!$('#modal').open) search() }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && app.page === 'writing') { event.preventDefault(); actions.saveDraft().catch(handleError) }
  if (event.key === 'Escape') document.body.classList.remove('mobilemenu')
})
window.addEventListener('desk-save', () => { if ($('#count')) $('#count').textContent = app.state.tasks.filter((task) => !task.done).length })
window.addEventListener('hashchange', () => route().catch(handleError))
$('#modal').addEventListener('close', () => document.body.append($('#toast')))
async function run() {
  const [catalog, workspace] = await Promise.all([api('library'), api('state')])
  Object.assign(app, { catalog, workspace, select })
  select(new URLSearchParams(location.search).get('project') || sessionStorage.getItem('selected-project'))
  await route()
}
run().catch((error) => {
  $('#main').innerHTML = empty(`${esc(error.message)} · 请检查本地工作区后刷新`, 'CircleAlert')
  console.error(error)
})
