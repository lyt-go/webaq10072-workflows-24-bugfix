import { createRouter, createWebHistory } from 'vue-router'

import Overview from '@/views/Overview.vue'
import WorkbenchView from '@/views/WorkbenchView.vue'
import { auditRouteComponent, isAuditScriptFailure } from '@/handover/auditRoute'
import { clearRouteFailure, reportRouteFailure } from '@/router/routeError'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'overview', component: Overview },
    { path: '/handover/materials', name: 'handover-materials', component: () => import('@/views/MaterialDesk.vue') },
    { path: '/handover/desk', name: 'handover-desk', component: () => import('@/views/HandoverDesk.vue') },
    { path: '/handover/published', name: 'handover-published', component: () => import('@/views/PublishedMaterial.vue') },
    // 核对页脚本独立懒加载：首次 404 时导航中止、停在原页，由守卫给出失败与恢复提示
    { path: '/handover/audit', name: 'handover-audit', component: auditRouteComponent },
    { path: '/handover/review', name: 'receipt-review', component: () => import('@/views/ReceiptReview.vue') },
    { path: '/:moduleKey', name: 'module', component: WorkbenchView, props: true },
  ],
})

// 脚本加载失败时不再静默：记录故障，原页面据此提示核对申请的真实受理状态和重试方式
router.onError((cause, to) => {
  reportRouteFailure({
    path: to.fullPath,
    message: cause instanceof Error ? cause.message : '页面脚本加载失败',
    kind: isAuditScriptFailure(cause) ? 'audit-script' : 'navigation',
  })
})

// 脚本恢复、导航成功后清掉失败横幅，避免旧的失败提示残留
router.afterEach(() => clearRouteFailure())

export default router
