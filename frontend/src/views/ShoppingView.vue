<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../api.js'
import { useListSync } from '../composables/useListSync.js'
import { showToast } from '../composables/useToast.js'
import { formatCents } from '../price.js'
import CheckToggle from '../components/CheckToggle.vue'

const route = useRoute()
const router = useRouter()
const listId = Number(route.params.id)

const list = ref(null)

// Mode protégé : actif par défaut en entrant sur l'écran courses.
const locked = ref(true)
const unlockProgress = ref(0)
const wiggling = ref(false)
let pressTimer = null
let progressFrame = null
const UNLOCK_MS = 1500

async function load() {
  try {
    list.value = await api.lists.one(listId)
  } catch (e) {
    if (e.status === 404) {
      showToast('Liste supprimée')
      router.push('/')
    } else {
      showToast('Erreur réseau, réessayez')
    }
  }
}

onMounted(load)
useListSync(listId, (msg) => {
  load()
  if (!msg) return // resync de reconnexion : pas de notif
  if (msg.action === 'item_added') showToast(`🛒 ${msg.itemName} ajouté à la liste`)
  else if (msg.action === 'item_updated') showToast(`✏️ ${msg.itemName} modifié`)
  else if (msg.action === 'item_deleted') showToast(`🗑️ ${msg.itemName} supprimé`)
  // item_checked / null : resync silencieux, pas de toast
})

const groups = computed(() => {
  if (!list.value) return []
  const map = new Map()
  for (const item of list.value.items) {
    const key = item.section_id ?? 'none'
    if (!map.has(key)) {
      map.set(key, { name: item.section_name ?? 'Sans rayon', items: [] })
    }
    map.get(key).items.push(item)
  }
  return [...map.values()]
})

const checkedCount = computed(() => list.value?.items.filter((i) => i.checked).length ?? 0)
const totalCount = computed(() => list.value?.items.length ?? 0)
const allDone = computed(() => totalCount.value > 0 && checkedCount.value === totalCount.value)

// Cocher/décocher : la SEULE action autorisée en mode protégé.
async function toggle(item) {
  item.checked = !item.checked // optimiste
  try {
    await api.items.update(item.id, { checked: item.checked })
  } catch {
    item.checked = !item.checked
    showToast('Erreur réseau, réessayez')
  }
}

// Toute autre interaction en mode verrouillé : feedback visuel, aucune action.
function guard(action) {
  if (locked.value) {
    wiggle()
    showToast('🔒 Maintenez le cadenas pour déverrouiller')
    return
  }
  action()
}

function wiggle() {
  wiggling.value = true
  setTimeout(() => (wiggling.value = false), 450)
}

// Déverrouillage : appui long de 1,5 s sur le cadenas.
function pressStart() {
  if (!locked.value) {
    // Déjà déverrouillé : un simple appui re-verrouille.
    locked.value = true
    showToast('🔒 Mode protégé activé')
    return
  }
  const startedAt = performance.now()
  const tick = (now) => {
    unlockProgress.value = Math.min((now - startedAt) / UNLOCK_MS, 1)
    progressFrame = requestAnimationFrame(tick)
  }
  progressFrame = requestAnimationFrame(tick)
  pressTimer = setTimeout(() => {
    cancelPress()
    locked.value = false
    showToast('🔓 Mode protégé désactivé')
  }, UNLOCK_MS)
}

function cancelPress() {
  clearTimeout(pressTimer)
  cancelAnimationFrame(progressFrame)
  pressTimer = null
  unlockProgress.value = 0
}

onBeforeUnmount(cancelPress)
</script>

<template>
  <div v-if="list" class="page shop-page">
    <header class="shop-head" :class="{ 'is-locked': locked }">
      <button
        class="btn-round"
        :class="{ 'locked-look': locked }"
        aria-label="Retour"
        @click="guard(() => router.push(`/lists/${listId}`))"
      >
        ←
      </button>
      <div class="shop-head-text">
        <h1 class="page-title" style="font-size: 22px">{{ list.name }}</h1>
        <p class="subtitle">{{ checkedCount }}/{{ totalCount }} dans le panier</p>
      </div>
      <button
        class="lock-btn"
        :class="{ 'is-wiggling': wiggling, 'is-open': !locked }"
        :aria-label="locked ? 'Maintenir pour déverrouiller' : 'Verrouiller'"
        @pointerdown.prevent="pressStart"
        @pointerup="cancelPress"
        @pointerleave="cancelPress"
        @pointercancel="cancelPress"
        @contextmenu.prevent
      >
        <svg class="lock-ring" viewBox="0 0 48 48">
          <circle cx="24" cy="24" r="21" class="ring-track" />
          <circle
            cx="24"
            cy="24"
            r="21"
            class="ring-fill"
            :style="{ strokeDashoffset: 132 * (1 - unlockProgress) }"
          />
        </svg>
        <span class="lock-glyph">{{ locked ? '🔒' : '🔓' }}</span>
      </button>
    </header>

    <div class="progress-track shop-progress">
      <div
        class="progress-fill"
        :style="{ width: totalCount ? (checkedCount / totalCount) * 100 + '%' : '0%' }"
      />
    </div>

    <p v-if="allDone" class="all-done">🎉 Tout est dans le panier !</p>

    <div v-if="totalCount === 0" class="empty">
      <span class="glyph">🛒</span>
      Cette liste est vide.
    </div>

    <template v-for="group in groups" :key="group.name">
      <h3 class="section-label">{{ group.name }}</h3>
      <div class="card">
        <div
          v-for="item in group.items"
          :key="item.id"
          class="shop-row"
          :class="{ done: item.checked }"
        >
          <button
            class="check-btn"
            :aria-label="item.checked ? `Décocher ${item.name}` : `Cocher ${item.name}`"
            @click="toggle(item)"
          >
            <CheckToggle :on="item.checked" />
          </button>
          <span class="shop-name">{{ item.name }}</span>
          <span v-if="item.quantity" class="shop-qty">{{ item.quantity }}</span>
          <span v-if="item.price_cents != null" class="shop-price">{{ formatCents(item.price_cents) }}</span>
        </div>
      </div>
    </template>

    <div class="bottom-bar" v-if="!locked">
      <button class="btn-primary" @click="router.push(`/lists/${listId}`)">
        ✏️ Modifier la liste
      </button>
    </div>
  </div>
</template>

<style scoped>
.shop-head {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 10px;
}

.shop-head-text {
  flex: 1;
  min-width: 0;
}

.locked-look {
  opacity: 0.35;
}

.lock-btn {
  position: relative;
  width: 48px;
  height: 48px;
  border-radius: 50%;
  background: var(--card);
  border: 1px solid var(--line);
  box-shadow: var(--shadow);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  touch-action: none;
}

.lock-btn.is-open {
  background: var(--green-soft);
  border-color: var(--green);
}

.lock-glyph {
  font-size: 19px;
}

.lock-ring {
  position: absolute;
  inset: -1px;
  width: 48px;
  height: 48px;
  transform: rotate(-90deg);
  pointer-events: none;
}

.ring-track {
  fill: none;
  stroke: transparent;
  stroke-width: 3;
}

.ring-fill {
  fill: none;
  stroke: var(--green);
  stroke-width: 3;
  stroke-linecap: round;
  stroke-dasharray: 132;
}

.shop-progress {
  height: 6px;
  border-radius: 3px;
  background: var(--green-soft);
  margin-bottom: 4px;
  overflow: hidden;
}

.progress-track .progress-fill {
  height: 100%;
  border-radius: 3px;
  background: var(--green);
  transition: width 0.4s cubic-bezier(0.2, 0.7, 0.3, 1);
}

.all-done {
  text-align: center;
  font-family: var(--font-display);
  font-variation-settings: 'opsz' 40, 'SOFT' 100, 'WONK' 1;
  font-size: 19px;
  font-weight: 600;
  color: var(--green-deep);
  margin: 14px 0 2px;
  animation: page-in 0.4s both;
}

/* Grosses lignes faciles à viser avec un pouce, même en marchant */
.shop-row {
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  min-height: 60px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--line);
  font-size: 17px;
  text-align: left;
  transition: background 0.2s;
}

.shop-row:last-child {
  border-bottom: none;
}

/* Seule la coche bascule l'état : grande zone tactile, pleine hauteur de ligne */
.check-btn {
  display: flex;
  align-items: center;
  margin: -12px 0;
  padding: 12px 6px 12px 0;
  border-radius: 12px;
  flex-shrink: 0;
}

.check-btn:active {
  background: var(--green-soft);
}

.shop-name {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
  font-weight: 500;
  transition: color 0.25s;
  position: relative;
}

.shop-row.done .shop-name {
  color: var(--ink-faint);
  text-decoration: line-through;
}

.shop-qty {
  color: var(--green-deep);
  font-size: 14px;
  font-weight: 600;
  background: var(--green-soft);
  border-radius: 8px;
  padding: 3px 8px;
  flex-shrink: 0;
}

.shop-row.done .shop-qty {
  opacity: 0.5;
}

.shop-price {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 14px;
  color: var(--ink-soft);
  flex-shrink: 0;
}

.shop-row.done .shop-price {
  opacity: 0.5;
}
</style>
