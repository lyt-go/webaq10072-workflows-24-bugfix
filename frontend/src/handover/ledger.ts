import { listRows } from '@/data/local-store'
import { MODULE_BY_KEY } from '@/data/modules'

export const materialKinds = ['简报正文', '离线摘录', '发布清单'] as const
export const receivingDesks = ['早班', '晚班', '发布值守'] as const
export type MaterialKind = typeof materialKinds[number]
export type Desk = typeof receivingDesks[number]

type Source = { module: string; row: number; title: string; state: string }
type Material = { id: string; title: string; kind: MaterialKind; revisions: Revision[] }
type Revision = { number: number; body: string; createdAt: string; state: '草稿' | '已核发' | '已撤回'; source?: Source }
type Handover = { id: string; materialId: string; revision: number; desk: Desk; state: '待领取' | '已领取' | '已办结' | '已退回'; createdAt: string; receipt?: Receipt }
type Receipt = { materialTitle: string; body: string; kind: MaterialKind; revision: number; source?: Source; receivedAt: string; resolution?: string }
type Event = { id: string; at: string; action: string; target: string; desk?: Desk }
export type ReceiptCheck = { id: string; title: string; revision: number; result: '相符' | '有出入'; note: string; checkedAt: string }
export type AuditState = '待接收' | '已接收' | '已结案'
/**
 * 交接核对申请：在点“交接核对”入口时先落盘，再导航到核对页脚本。
 * 脚本首次加载 404 时，这份申请仍在本地台账里，可据其判断核对是否已受理。
 */
export type AuditRequest = {
  id: string
  handoverId: string
  desk: Desk
  state: AuditState
  createdAt: string
  claimedAt?: string
  closedAt?: string
  /** 结案时由真正的核对入口固化的实收正文与办结依据，后续页面不得覆盖 */
  closingSnapshot?: { body: string; resolution?: string; revision: number }
}
type Ledger = { version: 1; materials: Material[]; handovers: Handover[]; events: Event[]; checks: ReceiptCheck[]; audits: AuditRequest[] }

const storageKey = 'inject-filter-desk:handover:v1'
const now = () => new Date().toISOString()
const id = () => globalThis.crypto?.randomUUID?.() ?? `local-${Date.now()}-${Math.random().toString(36).slice(2)}`

export function readLedger(): Ledger {
  const data = localStorage.getItem(storageKey)
  if (!data) return { version: 1, materials: [], handovers: [], events: [], checks: [], audits: [] }
  const loaded = JSON.parse(data) as Partial<Ledger>
  if (loaded.version !== 1 || !Array.isArray(loaded.materials) || !Array.isArray(loaded.handovers) || !Array.isArray(loaded.events)) {
    throw new Error('交接台账格式无法读取')
  }
  return {
    version: 1,
    materials: loaded.materials,
    handovers: loaded.handovers,
    events: loaded.events,
    checks: Array.isArray(loaded.checks) ? loaded.checks : [],
    // 旧版本台账没有核对申请字段，按空列表兼容，不阻断已办结记录的读取
    audits: Array.isArray(loaded.audits) ? loaded.audits : [],
  }
}

function update<T>(operation: (ledger: Ledger) => T): T {
  const ledger = readLedger()
  const result = operation(ledger)
  localStorage.setItem(storageKey, JSON.stringify(ledger))
  return result
}

function append(ledger: Ledger, action: string, target: string, desk?: Desk) {
  ledger.events.push({ id: id(), at: now(), action, target, desk })
}

function materialAt(ledger: Ledger, key: string) {
  const item = ledger.materials.find(r => r.id === key)
  if (!item) throw new Error('没有找到此材料')
  return item
}

function revisionAt(item: Material, number: number) {
  const revision = item.revisions.find(r => r.number === number)
  if (!revision) throw new Error('没有找到此材料版本')
  return revision
}

function handoverAt(ledger: Ledger, key: string) {
  const item = ledger.handovers.find(r => r.id === key)
  if (!item) throw new Error('没有找到此交接')
  return item
}

export function listSourceRecords() {
  return ['filter', 'whitelist', 'sanitize', 'batch'].flatMap(module => {
    const info = MODULE_BY_KEY.get(module)
    return info ? listRows(module).map(row => ({ module, row: row.id, title: `${info.name} · ${row[info.fields[0]]}`, state: row.status })) : []
  })
}

function makeRevision(number: number, body: string, source?: Source): Revision {
  const text = body.trim()
  if (!text || text.length > 60000) throw new Error('正文须为 1 至 60000 字符')
  return { number, body: text, createdAt: now(), state: '草稿', source }
}

export function registerMaterial(title: string, kind: MaterialKind, body: string, source?: Source) {
  const label = title.trim()
  if (!label || label.length > 80) throw new Error('标题须为 1 至 80 字符')
  if (!materialKinds.includes(kind)) throw new Error('材料类别无效')
  return update(ledger => {
    const item = { id: id(), title: label, kind, revisions: [makeRevision(1, body, source)] }
    ledger.materials.push(item)
    append(ledger, '登记材料', item.id)
    return item.id
  })
}

export function reviseMaterial(key: string, body: string, source?: Source) {
  return update(ledger => {
    const item = materialAt(ledger, key)
    const number = item.revisions[item.revisions.length - 1].number + 1
    item.revisions.push(makeRevision(number, body, source))
    append(ledger, '登记修订', item.id)
  })
}

export function changeRelease(key: string, number: number, next: '已核发' | '已撤回') {
  return update(ledger => {
    const revision = revisionAt(materialAt(ledger, key), number)
    if (next === '已核发' && revision.state !== '草稿') throw new Error('只能核发草稿版本')
    if (next === '已撤回' && revision.state !== '已核发') throw new Error('只能撤回已核发版本')
    revision.state = next
    append(ledger, next === '已核发' ? '核发材料' : '撤回核发', key)
  })
}

export function dispatchMaterial(key: string, number: number, desk: Desk) {
  if (!receivingDesks.includes(desk)) throw new Error('接班席无效')
  return update(ledger => {
    const item = materialAt(ledger, key)
    const revision = revisionAt(item, number)
    if (revision.state !== '已核发') throw new Error('该版本当前未核发')
    const transfer: Handover = { id: id(), materialId: key, revision: number, desk, state: '待领取', createdAt: now() }
    ledger.handovers.push(transfer)
    append(ledger, '送交接班席', transfer.id, desk)
    return transfer.id
  })
}

export function receiveHandover(key: string) {
  return update(ledger => {
    const handover = handoverAt(ledger, key)
    if (handover.state !== '待领取') throw new Error('此交接已经受理')
    const material = materialAt(ledger, handover.materialId)
    const revision = revisionAt(material, handover.revision)
    if (revision.state !== '已核发') throw new Error('材料已失去领取资格')
    handover.receipt = { materialTitle: material.title, body: revision.body, revision: revision.number,
      kind: material.kind, source: revision.source, receivedAt: now() }
    handover.state = '已领取'
    append(ledger, '领取材料', key, handover.desk)
  })
}

export function resolveHandover(key: string, next: '已办结' | '已退回', explanation: string) {
  const reason = explanation.trim()
  if (!reason || reason.length > 300) throw new Error('办理说明须为 1 至 300 字符')
  return update(ledger => {
    const handover = handoverAt(ledger, key)
    if (handover.state !== '已领取' || !handover.receipt) throw new Error('只有已领取的交接可以办结或退回')
    handover.state = next
    handover.receipt.resolution = reason
    append(ledger, next === '已办结' ? '办结交接' : '退回交接', key, handover.desk)
  })
}

export function publicCatalog(ledger: Ledger) {
  return ledger.materials.flatMap(material => material.revisions.filter(r => r.state === '已核发').map(revision => ({
    title: material.title, kind: material.kind, version: revision.number, body: revision.body,
  })))
}

export function internalReceipt(ledger: Ledger, key: string) {
  const handover = handoverAt(ledger, key)
  if (!handover.receipt) throw new Error('尚无领取凭据')
  return { version: 1, ...handover }
}

export function recordReceiptCheck(title: string, revision: number, result: ReceiptCheck['result'], note: string) {
  const explanation = note.trim()
  if (!explanation || explanation.length > 300) throw new Error('核对说明须为 1 至 300 字符')
  return update(ledger => {
    const item = { id: id(), title, revision, result, note: explanation, checkedAt: now() }
    ledger.checks.push(item)
    append(ledger, `回执核对${result}`, item.id)
    return item.id
  })
}

function auditAt(ledger: Ledger, key: string) {
  const item = ledger.audits.find(r => r.id === key)
  if (!item) throw new Error('没有找到此核对申请')
  return item
}

/** 只读查询某次交接当前未结案的核对申请（无则返回 undefined，不抛错）。 */
export function findOpenAudit(ledger: Ledger, handoverKey: string): AuditRequest | undefined {
  return ledger.audits.find(r => r.handoverId === handoverKey && r.state !== '已结案')
}

/**
 * 从接班办理页发起交接核对。核对申请必须先于核对页脚本落盘：
 * 即使核对页脚本首次 404，原页也能凭这份申请说明核对是否仍待处理。
 * 同一笔交接终生只保留一份核对申请：重复发起（含结案后原页再点继续）直接返回原申请，
 * 两个入口连续操作也不可能为同一笔核对留下第二份已处理事实。
 */
export function openAuditRequest(handoverKey: string): AuditRequest {
  return update(ledger => {
    const handover = handoverAt(ledger, handoverKey)
    if (handover.state !== '已办结' || !handover.receipt) {
      throw new Error('只有已经办结的门厅实收记录可以发起交接核对')
    }
    const existing = ledger.audits.find(r => r.handoverId === handoverKey)
    if (existing) return existing
    const request: AuditRequest = { id: id(), handoverId: handoverKey, desk: handover.desk, state: '待接收', createdAt: now() }
    ledger.audits.push(request)
    append(ledger, '发起交接核对', request.id, handover.desk)
    return request
  })
}

/**
 * 由真正的交接核对入口接收申请。只有仍处“待接收”的申请能被接收，
 * 原页面或第二个入口再操作都会拿到当前真实状态，无法重复受理。
 */
export function claimAuditRequest(key: string): AuditRequest {
  return update(ledger => {
    const request = auditAt(ledger, key)
    if (request.state !== '待接收') throw new Error(`此核对申请已经${request.state === '已接收' ? '被接收' : '结案'}，不能重复接收`)
    const handover = handoverAt(ledger, request.handoverId)
    if (handover.state !== '已办结' || !handover.receipt) throw new Error('对应的交接尚未办结，不能接收核对')
    request.state = '已接收'
    request.claimedAt = now()
    append(ledger, '接收交接核对', key, request.desk)
    return request
  })
}

/**
 * 只有接收到完整已办交接（已接收 + 实收凭据仍在）的申请才能核对结案。
 * 结案瞬间固化班长实际确认的实收正文与办结依据；之后任何页面都不能覆盖这份正文。
 */
export function closeAuditRequest(key: string): AuditRequest {
  return update(ledger => {
    const request = auditAt(ledger, key)
    if (request.state !== '已接收') {
      throw new Error(request.state === '待接收' ? '请先接收核对申请，再核对结案' : '此核对已经结案，不能重复结案')
    }
    const handover = handoverAt(ledger, request.handoverId)
    if (handover.state !== '已办结' || !handover.receipt) throw new Error('完整的已办交接不存在，不能核对结案')
    request.state = '已结案'
    request.closedAt = now()
    // 以 JSON 复制固化快照，后续台账变化不会回写到已确认的核对事实
    request.closingSnapshot = {
      body: handover.receipt.body,
      resolution: handover.receipt.resolution,
      revision: handover.receipt.revision,
    }
    append(ledger, '核对结案', key, request.desk)
    return request
  })
}
