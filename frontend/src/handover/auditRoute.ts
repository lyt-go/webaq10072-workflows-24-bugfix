import type { Component } from 'vue'

/**
 * 交接核对页脚本是按需懒加载的独立 chunk。生产浏览器正常时该请求拿到 200；
 * 这里提供一次性的 404 演练开关，复现“首次点交接核对，脚本响应 404”的生产故障。
 */
const failOnceKey = 'inject-filter-desk:handover:audit-script-fail-once'

/** 打开开关：下一次核对页脚本加载（含新开标签页的首次加载）会得到 404。 */
export function armAuditScript404(): void {
  localStorage.setItem(failOnceKey, '1')
}

/** 取消演练，核对页脚本恢复 200。 */
export function cancelAuditScript404(): void {
  localStorage.removeItem(failOnceKey)
}

export function isAuditScript404Armed(): boolean {
  return localStorage.getItem(failOnceKey) === '1'
}

/** 测试注入点：替换核对页组件的实际加载（生产代码不设置，始终走真实懒加载）。 */
let componentLoader: () => Promise<Component> = () => import('@/views/HandoverAudit.vue').then(module => module.default)

/** @internal 仅供单元测试替换组件加载器 */
export function __setAuditComponentLoaderForTest(loader: () => Promise<Component>): void {
  componentLoader = loader
}

/** 模拟核对页脚本的一次 HTTP 响应：开关打开时消费掉开关并抛 404，仅触发一次。 */
async function loadAuditComponent(): Promise<Component> {
  if (isAuditScript404Armed()) {
    localStorage.removeItem(failOnceKey)
    const error = new Error('交接核对页脚本首次加载失败：HTTP 404')
    error.name = 'AuditScriptMissingError'
    throw error
  }
  return componentLoader()
}

/** 路由表使用的懒加载组件，失败时抛出带标记的 chunk 加载错误，交由路由守卫提示。 */
export function auditRouteComponent(): Promise<Component> {
  return loadAuditComponent()
}

/** 识别“核对页脚本缺失”类故障（含演练 404 与真实的 chunk 加载失败）。 */
export function isAuditScriptFailure(cause: unknown): boolean {
  if (!(cause instanceof Error)) return false
  if (cause.name === 'AuditScriptMissingError') return true
  // vue-router 懒加载真实失败时抛 ChunkLoadError / Failed to fetch dynamically imported module；
  // 生产静态服务器对缺失 chunk 回退 HTML 时，浏览器按模块解析还会报 MIME 类型错误。
  return cause.name === 'ChunkLoadError'
    || /dynamically imported module|import\(.*HandoverAudit|Loading chunk|MIME type|expected a JavaScript module/i.test(cause.message)
}
