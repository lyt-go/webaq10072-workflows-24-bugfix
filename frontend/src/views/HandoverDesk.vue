<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  internalReceipt, receivingDesks, receiveHandover, resolveHandover, openAuditRequest,
  type AuditRequest, type Desk,
} from '@/handover/ledger'
import { useLedger } from '@/handover/useLedger'
import {
  armAuditScript404, cancelAuditScript404, isAuditScript404Armed, isAuditScriptFailure,
} from '@/handover/auditRoute'
import { useRouteFailure } from '@/router/routeError'

const { ledger, notice, error, run, refresh } = useLedger()
const router = useRouter()
const { failure, clearRouteFailure } = useRouteFailure()
const desk = ref<Desk>('早班')
const selected = ref('')
const explanation = ref('')
const navigating = ref(false)
const drillArmed = ref(isAuditScript404Armed())
const transfers = computed(() => ledger.value.handovers.filter(r => r.desk === desk.value))
const active = computed(() => transfers.value.find(r => r.id === selected.value))
const title = (key: string) => ledger.value.materials.find(r => r.id === key)?.title ?? '已归档材料'
const auditOfActive = computed(() => active.value
  ? ledger.value.audits.filter(r => r.handoverId === active.value!.id).pop()
  : undefined)
const routeAuditFailure = computed(() => (failure.value?.kind === 'audit-script' ? failure.value : null))

function resolve(next: '已办结' | '已退回') {
  if (run(() => { resolveHandover(selected.value, next, explanation.value); return true }, '办理结果已登记')) explanation.value = ''
}

async function exportReceipt() {
  const { downloadJson } = await import('@/handover/download')
  run(() => downloadJson('handover-receipt.json', internalReceipt(ledger.value, selected.value)), '内部回执已生成')
}

function auditStatusText(request: AuditRequest): string {
  if (request.state === '待接收') return '待接收：核对申请已登记，仍等待交接核对入口接收'
  if (request.state === '已接收') return '已接收：班长已从交接核对入口受理，可在该入口核对结案'
  return '已结案：实收正文与办结依据已固化，不能重复核对'
}

/**
 * 从接班办理发起交接核对：
 * 1. 先把核对申请写入本地台账（脚本 404 也不丢，可凭它说明核对是否仍待处理）；
 * 2. 再懒加载核对页脚本，脚本恢复后即前往真正的核对入口；
 * 3. 同一笔交接重复发起只返回原申请，不会留下第二份核对事实。
 */
async function goAudit() {
  if (!active.value || navigating.value) return
  navigating.value = true
  try {
    const request = run(() => openAuditRequest(active.value!.id), '交接核对申请已登记，正在前往核对入口')
    if (!request) return
    clearRouteFailure()
    await router.push('/handover/audit')
  } catch (cause) {
    if (isAuditScriptFailure(cause)) {
      // 导航被中止，画面停在接班办理：重读台账，把已落盘的申请状态展示给接班人
      refresh()
    } else {
      error.value = cause instanceof Error ? cause.message : '进入交接核对失败'
    }
  } finally {
    navigating.value = false
  }
}

function armDrill() {
  armAuditScript404()
  drillArmed.value = true
  notice.value = '演练已打开：下一次交接核对页脚本将返回 404（仅触发一次，随后自动恢复）'
  error.value = ''
}

function cancelDrill() {
  cancelAuditScript404()
  drillArmed.value = false
  clearRouteFailure()
  notice.value = '演练已取消，交接核对页脚本恢复 200'
  error.value = ''
}
</script>

<template>
  <section class="page handover-page">
    <header class="page-head"><div><h2>接班办理</h2><p class="page-desc">领取已核发材料、核对实收正文，再办结或退回。</p></div></header>
    <label>值守席 <select v-model="desk" @change="selected = ''; explanation = ''"><option v-for="name in receivingDesks" :key="name">{{ name }}</option></select></label>
    <ul class="handover-list">
      <li v-for="item in transfers" :key="item.id">
        <button class="btn" @click="selected = item.id; explanation = ''">{{ title(item.materialId) }} · 第 {{ item.revision }} 版</button>
        <span>{{ item.state }}</span>
      </li>
      <li v-if="!transfers.length">这个席位暂无交接</li>
    </ul>
    <section v-if="active" class="handover-card" aria-label="本次交接">
      <h3>{{ title(active.materialId) }} · {{ active.state }}</h3>
      <button v-if="active.state === '待领取'" class="btn primary" @click="run(() => receiveHandover(selected), '已领取材料')">领取材料</button>
      <template v-if="active.receipt">
        <h4>第 {{ active.receipt.revision }} 版实收正文</h4>
        <p class="handover-body">{{ active.receipt.body }}</p>
        <p v-if="active.receipt.source">来源 {{ active.receipt.source.title }} · {{ active.receipt.source.state }}</p>
        <p v-if="active.receipt.resolution">办理说明 {{ active.receipt.resolution }}</p>
        <button class="btn" @click="exportReceipt">下载内部回执</button>
      </template>
      <div v-if="active.state === '已领取'" class="handover-form">
        <label>办理说明 <input v-model="explanation" maxlength="300" /></label>
        <div><button class="btn primary" @click="resolve('已办结')">办结交接</button><button class="btn" @click="resolve('已退回')">退回交接</button></div>
      </div>
      <div v-if="active.state === '已办结'" class="handover-form">
        <h4>交接核对</h4>
        <p v-if="!auditOfActive">该笔门厅实收已办结，尚未发起核对。发起时会先在本地登记核对申请，再打开核对入口。</p>
        <p v-else>本次核对状态：{{ auditOfActive.state }}<br /><span class="page-desc">{{ auditStatusText(auditOfActive) }}</span></p>
        <div v-if="routeAuditFailure" role="alert" class="error-text handover-card">
          <p>交接核对页脚本首次加载失败（HTTP 404），画面停留在接班办理，本次没有进入核对入口。</p>
          <p v-if="auditOfActive?.state === '待接收'">本次核对尚未被任何入口接收，原核对仍待处理，未产生重复核对。脚本恢复后点下面的按钮即可继续前往真正的核对入口。</p>
          <p v-else-if="auditOfActive">本次核对当前为「{{ auditOfActive.state }}」，以该真实状态为准；脚本恢复后可继续前往核对入口查看。</p>
          <p v-else>脚本恢复后点下面的按钮即可继续前往真正的核对入口。</p>
        </div>
        <button class="btn primary" type="button" :disabled="navigating" @click="goAudit">
          {{ auditOfActive ? '继续前往交接核对' : '发起交接核对' }}
        </button>
      </div>
    </section>
    <section class="handover-card" aria-label="核对脚本演练">
      <h4>核对页脚本加载演练</h4>
      <p class="page-desc">模拟生产环境中“交接核对”页脚本首次请求 404：开关只生效一次，触发后自动恢复为 200，不影响其他页面。</p>
      <p v-if="drillArmed" class="warn-text">演练已打开：下一次进入交接核对将收到 404。</p>
      <div class="row-actions">
        <button class="btn" type="button" @click="armDrill">模拟下一次脚本 404</button>
        <button class="btn" type="button" @click="cancelDrill">取消演练（恢复 200）</button>
      </div>
    </section>
    <p v-if="notice" role="status">{{ notice }}</p>
    <p v-if="error" role="alert" class="error-text">{{ error }}</p>
  </section>
</template>
