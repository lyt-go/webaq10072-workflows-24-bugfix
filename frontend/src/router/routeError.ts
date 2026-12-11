import { readonly, ref } from 'vue'

/**
 * 路由懒加载脚本失败的全局提示状态。
 * 失败后当前标签页会停在原页面，由原页面与全局横幅共同说明：
 * 核对申请是否已受理、如何重试恢复，而不是静默卡住。
 */
export type RouteFailure = { path: string; message: string; kind: 'audit-script' | 'navigation' }

const failure = ref<RouteFailure | null>(null)

export function reportRouteFailure(next: RouteFailure): void {
  failure.value = next
}

export function clearRouteFailure(): void {
  failure.value = null
}

export function useRouteFailure() {
  return { failure: readonly(failure), reportRouteFailure, clearRouteFailure }
}
