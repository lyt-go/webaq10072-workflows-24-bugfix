// 交接核对领域逻辑验证：幂等发起、并发接收、结案守卫、快照固化、旧台账兼容。
import {
  readLedger, registerMaterial, changeRelease, dispatchMaterial, receiveHandover,
  resolveHandover, openAuditRequest, findOpenAudit, claimAuditRequest, closeAuditRequest,
} from '/workspace/frontend/src/handover/ledger.ts'

let failures = 0
function check(name: string, condition: boolean, detail = '') {
  if (condition) console.log(`PASS ${name}`)
  else { failures += 1; console.error(`FAIL ${name} ${detail}`) }
}

const store = new Map<string, string>()
globalThis.localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() { return store.size },
}

// 1) 完整业务流：登记 -> 核发 -> 送交 -> 领取 -> 办结
const materialId = registerMaterial('门厅安排', '简报正文', '北岭步道早班门厅安排正文')
changeRelease(materialId, 1, '已核发')
const handoverId = dispatchMaterial(materialId, 1, '早班')
receiveHandover(handoverId)
check('未办结时不能发起核对', (() => {
  try { openAuditRequest(handoverId); return false } catch { return true }
})())
resolveHandover(handoverId, '已办结', '实收正文核对一致，准予办结')
check('办结事实可查', readLedger().handovers.find(h => h.id === handoverId)?.state === '已办结')

// 2) 首次发起：申请先落盘，处于待接收
const first = openAuditRequest(handoverId)
check('首次申请为待接收', first.state === '待接收')
check('待接收可被查询到', findOpenAudit(readLedger(), handoverId)?.id === first.id)

// 3) 模拟脚本 404 后原页“继续”：重复发起必须返回同一申请，不产生第二条
const retry = openAuditRequest(handoverId)
check('重复发起返回同一申请', retry.id === first.id)
check('同一笔交接只有一份申请', readLedger().audits.filter(a => a.handoverId === handoverId).length === 1)

// 4) 两个入口抢接收：只有一个成功，另一个被拒绝
const claimed = claimAuditRequest(first.id)
check('班长接收成功', claimed.state === '已接收')
let secondClaimBlocked = false
try { claimAuditRequest(first.id) } catch { secondClaimBlocked = true }
check('第二个入口重复接收被拒绝', secondClaimBlocked)
check('拒绝后仍只有一份核对事实', readLedger().audits.length === 1)

// 5) 待接收状态不能结案：用第二笔交接验证“只在等页面的只能继续原申请”
const materialId2 = registerMaterial('门厅安排二', '离线摘录', '晚班离线摘录正文')
changeRelease(materialId2, 1, '已核发')
const handoverId2 = dispatchMaterial(materialId2, 1, '晚班')
receiveHandover(handoverId2)
resolveHandover(handoverId2, '已办结', '第二笔办结依据')
const pendingAudit = openAuditRequest(handoverId2)
let closePendingBlocked = false
try { closeAuditRequest(pendingAudit.id) } catch { closePendingBlocked = true }
check('待接收申请不能直接结案', closePendingBlocked)
check('未结案申请仍可查询、可继续原申请', findOpenAudit(readLedger(), handoverId2)?.id === pendingAudit.id)

// 6) 结案：只有已接收且凭据完整的才能结案，并固化正文与依据
const closed = closeAuditRequest(first.id)
check('结案状态正确', closed.state === '已结案' && !!closed.closedAt && !!closed.closingSnapshot)
check('固化的正文与实收一致', closed.closingSnapshot?.body === '北岭步道早班门厅安排正文')
check('固化的办结依据一致', closed.closingSnapshot?.resolution === '实收正文核对一致，准予办结')

// 7) 结案后不可重复结案，也不生成第二份申请
let doubleCloseBlocked = false
try { closeAuditRequest(first.id) } catch { doubleCloseBlocked = true }
check('重复结案被拒绝', doubleCloseBlocked)
const afterClose = openAuditRequest(handoverId)
check('结案后再点继续仍指向原申请', afterClose.id === first.id && afterClose.state === '已结案')
check('全流程只有两份申请（两笔交接各一份）', readLedger().audits.length === 2)

// 8) 原页回来不能覆盖班长确认的正文：写盘覆盖交接正文不影响已固化快照
const ledgerBefore = readLedger()
const target = ledgerBefore.handovers.find(h => h.id === handoverId)!
target.receipt!.body = '被原页面改写的正文'
target.receipt!.resolution = '被原页面改写的依据'
// 模拟原页面把改写后的整份台账写回（应用内所有写操作最终也是整份落盘）
localStorage.setItem('inject-filter-desk:handover:v1', JSON.stringify(ledgerBefore))
const snapshot = readLedger().audits.find(a => a.id === first.id)!.closingSnapshot!
check('台账正文已被写盘覆盖', readLedger().handovers.find(h => h.id === handoverId)!.receipt!.body === '被原页面改写的正文')
check('结案固化正文未被覆盖', snapshot.body === '北岭步道早班门厅安排正文')
check('结案固化依据未被覆盖', snapshot.resolution === '实收正文核对一致，准予办结')

// 9) 旧版本台账（无 audits 字段）可读，不阻断已办结记录
store.set('inject-filter-desk:handover:v1', JSON.stringify({
  version: 1, materials: [], handovers: [], events: [], checks: [],
}))
const migrated = readLedger()
check('旧台账兼容为空白核对列表', Array.isArray(migrated.audits) && migrated.audits.length === 0)

// 10) 办理流水：发起/接收/结案各一条，无重复受理事件
store.delete('inject-filter-desk:handover:v1')
const m3 = registerMaterial('门厅安排三', '发布清单', '发布清单正文')
changeRelease(m3, 1, '已核发')
const h3 = dispatchMaterial(m3, 1, '发布值守')
receiveHandover(h3); resolveHandover(h3, '已办结', '第三笔依据')
const a3 = openAuditRequest(h3)
claimAuditRequest(a3.id); closeAuditRequest(a3.id)
const flow = readLedger().events.filter(e => e.target === a3.id).map(e => e.action)
check('核对流水为 发起->接收->结案', JSON.stringify(flow) === JSON.stringify(['发起交接核对', '接收交接核对', '核对结案']))

if (failures) { console.error(`\n${failures} 项验证失败`); process.exit(1) }
console.log('\n全部验证通过')
