import { $, app, actions, cats, esc, icon, btn, ib, go, tabs, category, sub, empty, titlebar, popup, close, toast, download, today, opt, save, handleError } from './core.js'
import { markup } from './materials.js'

let status = 'open'
let type = '全部'
const byDay = (a, b) => Number(a.done) - Number(b.done) || (a.due || '9999').localeCompare(b.due || '9999')
const taskList = () => app.state.tasks.slice().sort(byDay)
const count = () => app.state.tasks.filter((task) => !task.done).length
function taskRow(task, slim = false) {
  const due = task.due ? `<small class="${!task.done && task.due < today() ? 'late' : ''}">${icon('CalendarDays', 13)}${esc(task.due)}</small>` : ''
  return `<div class="taskrow ${task.done ? 'checked' : ''}">${btn('toggle', task.done ? icon('Check', 14) : '', '', 'check', task.id, task.done ? '标记未完成' : '标记完成')}<button class="tasktitle" data-act="task" data-id="${task.id}"><b>${esc(task.title)}</b>${!slim && task.body ? `<small>${esc(task.body.slice(0, 155))}</small>` : ''}</button>${!slim ? due : ''}${category(task.category)}${!slim ? ib('task', 'Pencil', task.id, '编辑任务') : ''}</div>`
}
export function tasksMini() {
  return `${titlebar(`待办事项 <span class="count">${count()}</span>`, go('tasks', `查看全部 ${icon('ChevronRight', 15)}`, '', 'textbtn subtle'))}<div class="taskrows">${taskList().filter((task) => !task.done).slice(0, 4).map((task) => taskRow(task, true)).join('') || empty('已完成所有待办', 'CircleCheck')}</div>${btn('task', '添加任务', 'Plus', 'addtask')}`
}
export function tasks() {
  const list = taskList().filter((task) => status === 'all' || task.done === (status === 'done')).filter((task) => type === '全部' || type === task.category)
  return `${sub(`共 ${app.state.tasks.length} 项任务，已完成 ${app.state.tasks.length - count()} 项。点击标题编辑内容或截止日期。`, btn('task', '新建任务', 'Plus', 'btn primary'))}<section class="panel"><div class="row wrap">${tabs({ open: `待完成 ${count()}`, done: '已完成', all: '全部任务' }, status, 'status')}<select id="taskgroup" aria-label="按类别筛选">${opt(Object.fromEntries(['全部', ...cats].map((cat) => [cat, cat === '全部' ? '全部类别' : cat])), type)}</select></div><div class="taskrows">${list.map((task) => taskRow(task)).join('') || empty('当前条件下没有任务', 'ClipboardCheck')}</div></section>`
}
export function notes() {
  const list = app.state.notes
  return `${sub('记录研究判断、讨论结论和实验观察。笔记保存在本机。', btn('note', '新建笔记', 'Plus', 'btn primary'))}${list.length ? `<div class="notegrid">${list.map((note) => `<button class="panel note" data-act="readNote" data-id="${note.id}"><div class="row">${category(note.category)}<small>${esc(note.updated)}</small></div><h2>${esc(note.title)}</h2><p>${esc(note.body.slice(0, 200))}</p></button>`).join('')}</div>` : `<div class="panel placeholder">${empty('还没有研究笔记', 'NotebookPen')}<p>记录本项目的研究问题、实验观察与讨论结论。</p></div>`}`
}
const find = (kind, id) => app.state[kind].find((row) => row.id === id)
function edit(kind, id, initial = {}) {
  const isTask = kind === 'tasks'
  const row = find(kind, id) || initial
  const field = (label, input) => `<label>${label}${input}</label>`
  const inputs = `${field('标题', `<input name="title" maxlength="150" required autofocus value="${esc(row.title)}" placeholder="${isTask ? '下一步要完成什么？' : '笔记标题'}">`)}<div class="line">${field('类别', `<select name="category">${opt(Object.fromEntries(cats.map((cat) => [cat, cat])), row.category || '论文')}</select>`)}${isTask ? field('截止日期（选填）', `<input type="date" name="due" value="${esc(row.due)}">`) : ''}</div>${field(isTask ? '说明（选填）' : '内容 · 支持 Markdown', `<textarea name="body" rows="${isTask ? 4 : 10}">${esc(row.body)}</textarea>`)}`
  popup(`${id ? '编辑' : '新建'}${isTask ? '任务' : '笔记'}`, `<form id="editform">${inputs}<div class="row foot">${id ? btn('remove', '删除', 'Trash2', 'textbtn danger', `${kind}/${id}`) : '<span></span>'}<div class="tools">${btn('close', '取消')}<button class="btn primary">保存${isTask ? '任务' : '笔记'}</button></div></div></form>`, isTask ? '' : 'notedialog')
  $('#editform').onsubmit = async (event) => {
    event.preventDefault()
    const values = Object.fromEntries(new FormData(event.target))
    if (!values.title.trim()) return toast('请填写标题')
    const record = { ...values, id: id || crypto.randomUUID(), ...(isTask ? { done: !!row.done } : { updated: today() }) }
    event.submitter.disabled = true
    try {
      await save((state) => {
        const index = state[kind].findIndex((item) => item.id === id)
        if (index >= 0) state[kind].splice(index, 1, record)
        else state[kind].unshift(record)
      })
      if (isTask && !id) { status = 'open'; type = '全部' }
      close()
      refreshWork()
      toast(isTask ? '任务已保存' : '已保存到研究笔记')
    } catch (error) { handleError(error) } finally { event.submitter.disabled = false }
  }
}
function refreshWork() {
  if (['tasks', 'notes', 'home', 'projects', 'library', 'progress'].includes(app.page)) app.render()
}
document.addEventListener('change', (event) => {
  if (event.target.id === 'taskgroup') { type = event.target.value; app.render() }
})
Object.assign(actions, {
  task(id = '', element, initial) { edit('tasks', id, initial) },
  note(id = '', element, initial) { edit('notes', id, initial) },
  readNote(id) {
    const note = find('notes', id)
    popup(esc(note.title), `<div class="row">${category(note.category)}<small>${esc(note.updated)}</small></div><article class="prose">${markup(note.body)}</article><div class="tools foot">${btn('noteDownload', '下载 Markdown', 'Download', 'btn', id)}${btn('note', '编辑', 'Pencil', 'btn primary', id)}</div>`, 'reader')
  },
  noteDownload(id) {
    const note = find('notes', id)
    download(`${note.title}.md`, `# ${note.title}\n\n${note.body}`)
  },
  status(id) { status = id; app.render() },
  async toggle(id) {
    await save((state) => { const row = state.tasks.find((task) => task.id === id); row.done = !row.done })
    refreshWork()
    toast(find('tasks', id).done ? '已完成 · 可以在已完成列表中恢复' : '已移回待办')
  },
  remove(id) {
    const [kind, key] = id.split('/')
    popup('确认删除', `<p>删除「${esc(find(kind, key).title)}」？删除前的记录可在数据管理中找到。</p><div class="tools foot">${btn('close', '取消')}${btn('confirmRemove', '确认删除', 'Trash2', 'btn danger', id)}</div>`)
  },
  async confirmRemove(id) {
    const [kind, key] = id.split('/')
    await save((state) => { state[kind] = state[kind].filter((row) => row.id !== key) })
    close()
    refreshWork()
    toast('已删除')
  },
})
