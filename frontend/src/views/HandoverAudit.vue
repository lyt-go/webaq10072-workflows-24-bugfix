<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  receivingDesks, claimAuditRequest, closeAuditRequest, internalReceipt, type AuditRequest,
} from '@/handover/ledger'
import { useLedger } from '@/handover/useLedger'
import { useRouteFailure } from '@/router/routeError'

const { ledger, notice, error, run } = useLedger()
const { failure } = useRouteFailure()
const filter = ref('全部')
const selectedAudit = ref('')
const events = computed(() => ledger.value.events.filter(r => filter.value === '全部' || r.desk === filter.value).slice().reverse())
const audits = computed(() => ledger.value.audits.slice().reverse())
const activeAudit = computed(() => audits.value.find(r => r.id === selectedAudit.value))
const handoverOf = (request: AuditRequest) => ledger.value.handovers.find(r => r.id === request.handoverId)
const materialTitle = (materialId: string) => ledger.value.materials.find(m => m.id === materialId)?.title ?? '归档材料'
const auditTitle = (request: AuditRequest) => {
  const handover = handoverOf(request)
  return handover ? `${materialTitle(handover.materialId)} · 第 ${handover.revision} 版` : '已归档交接'
}
const labels = computed(() => new Map([
  ...ledger.value.checks.map(r => [r.id, r.title] as const),
  ...ledger.value.materials.map(r => [r.id, r.title] as const),
  ...ledger.value.audits.map(r => [r.id, auditTitle(r)] as const),
  ...ledger.value.handovers.map(r => [r.id, ledger.value.materials.find(m => m.id === r.materialId)?.title ?? '归档材料'] as const),
]))

function claim(request: AuditRequest) {
  run(() => claimAuditRequest(request.id), '已接收核对申请：完整已办交接核对无误后可结案')
}

function close(request: AuditRequest) {
  run(() => closeAuditRequest(request.id), '核对已结案：实收正文与办结依据已固化')
}

async function exportReceipt(request: AuditRequest) {
  const handover = handoverOf(request)
  if (!handover) { error.value = '没有找到对应交接，无法生成回执'; return }
  const { downloadJson } = await import('@/handover/download')
  run(() => downloadJson('handover-receipt.json', internalReceipt(ledger.value, handover.id)), '内部回执已生成')
}

const scriptFailure = computed(() => (failure.value?.kind === 'audit-script' ? failure.value : null))
</script>

<template>
  <section class="page handover-page">
    <header class="page-head"><div><h2>交接核对</h2><p class="page-desc">按席位核对核发、领取及办结等实际办理记录；接收核对申请并对完整已办交接核对结案。</p></div></header>

    <p v-if="scriptFailure" role="alert" class="error-text handover-card">
      交接核对页脚本曾加载失败（HTTP 404）。脚本现已恢复：原申请若仍是“待接收”，说明尚未被受理，可在此正常接收；已被接收或结案的以列表状态为准，重复操作会被拒绝。
    </p>

    <section aria-label="核对申请">
      <h3>核对申请</h3>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>发起时间</th><th>交接材料</th><th>接班席</th><th>核对状态</th><th>操作</th></tr></thead>
          <tbody>
            <tr v-for="request in audits" :key="request.id">
              <td>{{ new Date(request.createdAt).toLocaleString() }}</td>
              <td><button class="link" type="button" @click="selectedAudit = request.id">{{ auditTitle(request) }}</button></td>
              <td>{{ request.desk }}</td>
              <td>{{ request.state }}</td>
              <td class="row-actions">
                <button v-if="request.state === '待接收'" class="btn primary" type="button" @click="claim(request)">接收核对</button>
                <button v-if="request.state === '已接收'" class="btn primary" type="button" @click="close(request)">核对结案</button>
                <button class="btn" type="button" :disabled="!handoverOf(request)?.receipt" @click="exportReceipt(request)">下载回执</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="!audits.length">暂无交接核对申请</p>
    </section>

    <section v-if="activeAudit" class="handover-card" aria-label="核对详情">
      <h3>{{ auditTitle(activeAudit) }} · {{ activeAudit.state }}</h3>
      <p class="page-desc">
        发起 {{ new Date(activeAudit.createdAt).toLocaleString() }}<template v-if="activeAudit.claimedAt"> · 接收 {{ new Date(activeAudit.claimedAt).toLocaleString() }}</template><template v-if="activeAudit.closedAt"> · 结案 {{ new Date(activeAudit.closedAt).toLocaleString() }}</template>
      </p>
      <template v-if="activeAudit.closingSnapshot">
        <h4>结案固化的实收正文（任何页面不可覆盖）</h4>
        <p class="handover-body">{{ activeAudit.closingSnapshot.body }}</p>
        <p v-if="activeAudit.closingSnapshot.resolution">办结依据 {{ activeAudit.closingSnapshot.resolution }}</p>
      </template>
      <template v-else-if="handoverOf(activeAudit)?.receipt">
        <h4>第 {{ handoverOf(activeAudit)!.receipt!.revision }} 版实收正文</h4>
        <p class="handover-body">{{ handoverOf(activeAudit)!.receipt!.body }}</p>
        <p v-if="handoverOf(activeAudit)!.receipt!.resolution">办理说明 {{ handoverOf(activeAudit)!.receipt!.resolution }}</p>
      </template>
      <p v-else class="error-text">该申请对应的交接尚无完整实收凭据，只能回接班办理继续原申请，不能在此结案。</p>
    </section>

    <h3>办理流水</h3>
    <label>办理席位 <select v-model="filter"><option>全部</option><option v-for="desk in receivingDesks" :key="desk">{{ desk }}</option></select></label>
    <div class="table-scroll">
      <table class="data-table"><thead><tr><th>办理时间</th><th>材料</th><th>办理动作</th><th>接班席</th></tr></thead><tbody>
        <tr v-for="event in events" :key="event.id"><td>{{ new Date(event.at).toLocaleString() }}</td><td>{{ labels.get(event.target) }}</td><td>{{ event.action }}</td><td>{{ event.desk ?? '—' }}</td></tr>
      </tbody></table>
    </div>
    <p v-if="!events.length">暂无匹配的办理记录</p>
    <p v-if="notice" role="status">{{ notice }}</p>
    <p v-if="error" role="alert" class="error-text">{{ error }}</p>
  </section>
</template>
