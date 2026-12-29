export const $ = (selector) => document.querySelector(selector)
export const app = { lib: {}, catalog: {}, state: {}, workspace: {}, page: 'projects' }
export const actions = {}
export const hosted = false
export const cats = ['论文', '实验', '资料', '组会', '计划', '查新', '其他']
export const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
export const icon = (name, size = 18) => `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><use href="/icons.svg#${name}"/></svg>`
export const btn = (act, text, ico = '', cls = 'btn', id = '', title = '') => `<button type="button" class="${cls}" data-act="${act}" data-id="${esc(id)}" ${title ? `title="${esc(title)}" aria-label="${esc(title)}"` : ''}>${ico ? icon(ico, 17) : ''}${text}</button>`
export const ib = (act, ico, id, title) => btn(act, '', ico, 'ib', id, title)
export const go = (page, text, ico = '', cls = 'btn') => btn('go', text, ico, cls, page)
export const dl = (id, text, cls = 'btn', ico = 'Download') => `<a class="${cls}" href="/asset/${esc(id)}?project=${esc(app.project)}&download=1" download>${icon(ico, 16)}${text}</a>`
export const opt = (values, value) => Object.entries(values).map(([key, label]) => `<option value="${esc(key)}" ${key === String(value) ? 'selected' : ''}>${esc(label)}</option>`).join('')
export const tag = (text, cls = '') => `<span class="tag ${cls}">${esc(text)}</span>`
export const category = (text) => tag(text, 'c' + cats.indexOf(text))
export const tabs = (options, current, act) => `<div class="tabs">${Object.entries(options).map(([key, label]) => btn(act, label, '', current === key ? 'on' : '', key)).join('')}</div>`
export const sub = (text, controls = '') => `<div class="sub"><span>${text}</span><div class="tools">${controls}</div></div>`
export const empty = (text, ico = 'FolderOpen') => `<div class="empty">${icon(ico, 30)}${text}</div>`
export const titlebar = (text, more = '') => `<div class="row"><h2>${text}</h2>${more}</div>`
export const today = (date = new Date()) => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')

export function popup(title, html, css = '') {
  const dialog = $('#modal')
  document.body.append($('#toast'))
  dialog.className = css
  dialog.innerHTML = `<div class="modalhead"><h2>${title}</h2>${ib('close', 'X', '', '关闭')}</div><div class="modalbody">${html}</div>`
  dialog.setAttribute('aria-label', dialog.querySelector('h2').textContent)
  if (!dialog.open) dialog.showModal()
  dialog.querySelector('.modalbody').scrollTop = 0
  dialog.querySelector('[autofocus]')?.focus()
}
export const close = () => $('#modal').close()
let timer
export function toast(message) {
  clearTimeout(timer)
  const element = $('#toast')
  element.textContent = message
  ;($('#modal').open ? $('#modal') : document.body).append(element)
  element.classList.add('visible')
  timer = setTimeout(() => element.classList.remove('visible'), 3300)
}

export async function api(path, body) {
  const response = await fetch('/api/' + path, body === undefined ? {} : {
    method: 'POST', headers: { 'X-Desk': '1' }, body: body instanceof File ? body : JSON.stringify(body),
  })
  const value = await response.json()
  if (!response.ok) throw Error(value.error || '本地服务异常')
  return value
}
export async function binary(path, body, filename) {
  const response = await fetch('/api/' + path, {
    method: 'POST', headers: { 'X-Desk': '1' }, body: body instanceof File ? body : JSON.stringify(body ?? {}),
  })
  if (!response.ok) throw Error((await response.json()).error || '导出失败')
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}
let pending = Promise.resolve()
export function save(change, global = false) {
  const project = app.project
  const run = async () => {
    const next = structuredClone(app.workspace)
    change(global ? next : next.projects[project])
    app.workspace = await api('save', next)
    app.select(app.project)
    window.dispatchEvent(new Event('desk-save'))
  }
  const result = pending.then(run)
  pending = result.catch(() => {})
  return result
}
export function download(name, text, mime = 'text/plain;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type: mime }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}
export const jsonFile = (name, data) => download(name + '.json', JSON.stringify(data, null, 2), 'application/json')
export async function copy(text) {
  await navigator.clipboard.writeText(text)
  toast('已复制到剪贴板')
}
export const localDoc = (id) => app.lib.docs.find((doc) => doc.id === id)
export const noteFor = (title, body, category = '论文') => actions.note('', null, { title, body, category })
export const warning = (message) => `<div class="notice warn">${icon('CircleAlert')}<span>${esc(message)}</span></div>`
export function handleError(error) {
  toast(error.message === 'Failed to fetch' ? '本地服务未连接，请重新启动科研台。' : error.message)
}
Object.assign(actions, {
  close,
  go(id) { close(); app.navigate(id) },
})
