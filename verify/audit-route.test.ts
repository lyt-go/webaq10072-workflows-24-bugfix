// 验证核对页脚本 404 演练：开关只触发一次，随后自动恢复 200 路径。
import {
  armAuditScript404, cancelAuditScript404, isAuditScript404Armed, isAuditScriptFailure,
  auditRouteComponent, __setAuditComponentLoaderForTest,
} from '/workspace/frontend/src/handover/auditRoute.ts'

// 用假组件代替真实 .vue 加载，模拟 200 时返回组件
__setAuditComponentLoaderForTest(async () => ({ name: 'FakeHandoverAudit' }))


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

// 正常情况下脚本可加载（200 路径）
const okComponent = await auditRouteComponent()
check('正常时核对页脚本能加载', typeof okComponent === 'object' || typeof okComponent === 'function')

// 打开 404 演练
armAuditScript404()
check('演练开关已打开', isAuditScript404Armed())
let firstFailed = false
let firstError: unknown
try { await auditRouteComponent() } catch (cause) { firstFailed = true; firstError = cause }
check('首次加载抛 404', firstFailed)
check('失败可被识别为核对脚本故障', isAuditScriptFailure(firstError))
check('404 仅消费一次，开关已自动清除', !isAuditScript404Armed())

// 恢复后再次加载成功（脚本重新可用）
const recovered = await auditRouteComponent()
check('恢复后脚本能再次加载（200）', typeof recovered === 'object' || typeof recovered === 'function')

// 第二次不再 404
let secondFailed = false
try { await auditRouteComponent() } catch { secondFailed = true }
check('后续加载不再失败', !secondFailed)

// 取消演练
armAuditScript404()
cancelAuditScript404()
let afterCancelFailed = false
try { await auditRouteComponent() } catch { afterCancelFailed = true }
check('取消演练后加载成功', !afterCancelFailed)

// 真实 chunk 加载失败也能被识别
const chunkError = new Error('Failed to fetch dynamically imported module: /assets/HandoverAudit-x.js')
chunkError.name = 'ChunkLoadError'
check('真实 ChunkLoadError 也被识别', isAuditScriptFailure(chunkError))
check('无关错误不被识别', !isAuditScriptFailure(new Error('网络问题')))

if (failures) { console.error(`\n${failures} 项验证失败`); process.exit(1) }
console.log('\n全部验证通过')
