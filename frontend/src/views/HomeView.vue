<script setup>
import { ref, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { api } from '../api.js'
import { showToast } from '../composables/useToast.js'
import SheetModal from '../components/SheetModal.vue'
import { usePush } from '../composables/usePush.js'

const router = useRouter()
const push = usePush()
onMounted(() => { push.refresh() })

async function toggleNotifications() {
  try {
    if (push.enabled.value) {
      await push.disable()
      showToast('🔕 Notifications désactivées')
    } else {
      await push.enable()
      if (push.permission.value === 'granted') showToast('🔔 Notifications activées')
      else showToast('Autorisation refusée')
    }
  } catch {
    showToast('Erreur, réessayez')
  }
}
const lists = ref([])
const loaded = ref(false)

const version = ref(null)
onMounted(async () => {
  try {
    const v = await api.version()
    version.value = v.id || null
  } catch {
    version.value = null
  }
})

const creating = ref(false)
const newName = ref('')
const popular = ref([])
const selectedProducts = ref([])
const menuList = ref(null)
const renaming = ref(false)
const renameValue = ref('')
const confirmingDelete = ref(false)

async function load() {
  lists.value = await api.lists.all()
  loaded.value = true
}

onMounted(load)

function formatDate(iso) {
  return new Date(iso).toLocaleDateString('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long'
  })
}

function defaultName() {
  const d = new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })
  return `Courses du ${d}`
}

async function openCreate() {
  newName.value = defaultName()
  selectedProducts.value = []
  popular.value = []
  creating.value = true
  try {
    popular.value = await api.products.popular()
  } catch {
    popular.value = []
  }
}

function toggleProduct(p) {
  const i = selectedProducts.value.findIndex(
    (x) => x.name.trim().toLowerCase() === p.name.trim().toLowerCase()
  )
  if (i === -1) selectedProducts.value.push(p)
  else selectedProducts.value.splice(i, 1)
}

function isSelected(p) {
  return selectedProducts.value.some(
    (x) => x.name.trim().toLowerCase() === p.name.trim().toLowerCase()
  )
}

async function create() {
  if (!newName.value.trim()) return
  const list = await api.lists.create(newName.value.trim())
  try {
    for (const p of selectedProducts.value) {
      await api.items.create(list.id, { name: p.name, section_id: p.section_id ?? null })
    }
  } catch {
    showToast('Certains produits n\'ont pas été ajoutés')
  }
  creating.value = false
  router.push(`/lists/${list.id}`)
}

function openMenu(list) {
  menuList.value = list
  renaming.value = false
  confirmingDelete.value = false
}

async function duplicate() {
  const copy = await api.lists.duplicate(menuList.value.id)
  menuList.value = null
  showToast('Liste copiée ✓')
  router.push(`/lists/${copy.id}`)
}

function startRename() {
  renameValue.value = menuList.value.name
  renaming.value = true
}

async function rename() {
  if (!renameValue.value.trim()) return
  await api.lists.rename(menuList.value.id, renameValue.value.trim())
  menuList.value = null
  await load()
}

async function removeList() {
  await api.lists.remove(menuList.value.id)
  menuList.value = null
  showToast('Liste supprimée')
  await load()
}

function progress(list) {
  return list.total_items === 0 ? 0 : Math.round((list.checked_items / list.total_items) * 100)
}
</script>

<template>
  <div class="page">
    <header class="page-head">
      <h1 class="page-title">Mes <em>courses</em></h1>
      <button
        v-if="push.isSupported.value"
        class="btn-round"
        :aria-label="push.enabled.value ? 'Désactiver les notifications' : 'Activer les notifications'"
        :disabled="push.busy.value"
        @click="toggleNotifications"
      >
        {{ push.enabled.value ? '🔔' : '🔕' }}
      </button>
      <button class="btn-round" aria-label="Gérer les produits" @click="router.push('/produits')">
        🏷️
      </button>
      <button class="btn-round" aria-label="Gérer les rayons" @click="router.push('/rayons')">
        🗂️
      </button>
    </header>

    <div v-if="loaded && lists.length === 0" class="empty">
      <span class="glyph">🧺</span>
      Aucune liste pour l'instant.<br />
      Créez votre première liste de courses !
    </div>

    <div class="stagger">
      <article
        v-for="list in lists"
        :key="list.id"
        class="card list-card"
        @click="router.push(`/lists/${list.id}`)"
      >
        <div class="list-card-main">
          <h2 class="list-card-name">{{ list.name }}</h2>
          <p class="list-card-meta">
            {{ formatDate(list.created_at) }} ·
            <template v-if="list.total_items > 0">
              {{ list.checked_items }}/{{ list.total_items }} articles
            </template>
            <template v-else>vide</template>
          </p>
          <div v-if="list.total_items > 0" class="progress-track">
            <div class="progress-fill" :style="{ width: progress(list) + '%' }" />
          </div>
        </div>
        <button
          class="btn-round list-card-menu"
          aria-label="Actions"
          @click.stop="openMenu(list)"
        >
          ⋯
        </button>
      </article>
    </div>

    <div class="bottom-bar">
      <button class="btn-primary" @click="openCreate">＋ Nouvelle liste</button>
    </div>

    <p v-if="version" class="app-version" :title="version">v: {{ version.slice(0, 8) }}</p>

    <!-- Création -->
    <SheetModal v-if="creating" title="Nouvelle liste" @close="creating = false">
      <div class="field">
        <label for="new-list-name">Nom de la liste</label>
        <input id="new-list-name" v-model="newName" autocomplete="off" @keyup.enter="create" />
      </div>
      <div v-if="popular.length" class="suggest">
        <p class="suggest-label">Produits fréquents</p>
        <div class="suggest-chips">
          <button
            v-for="p in popular"
            :key="p.name"
            type="button"
            class="chip"
            :class="{ 'is-on': isSelected(p) }"
            @click="toggleProduct(p)"
          >
            {{ p.name }}
          </button>
        </div>
      </div>
      <div class="sheet-actions">
        <button class="btn-cancel" @click="creating = false">Annuler</button>
        <button class="btn-primary" @click="create">Créer</button>
      </div>
    </SheetModal>

    <!-- Menu d'actions sur une liste -->
    <SheetModal
      v-if="menuList"
      :title="menuList.name"
      @close="menuList = null"
    >
      <template v-if="renaming">
        <div class="field">
          <label for="rename-list">Nouveau nom</label>
          <input id="rename-list" v-model="renameValue" autocomplete="off" @keyup.enter="rename" />
        </div>
        <div class="sheet-actions">
          <button class="btn-cancel" @click="renaming = false">Annuler</button>
          <button class="btn-primary" @click="rename">Renommer</button>
        </div>
      </template>
      <template v-else-if="confirmingDelete">
        <p class="confirm-text">Supprimer définitivement cette liste et tous ses articles ?</p>
        <div class="sheet-actions">
          <button class="btn-cancel" @click="confirmingDelete = false">Annuler</button>
          <button class="btn-danger" style="flex: 1" @click="removeList">Supprimer</button>
        </div>
      </template>
      <template v-else>
        <button class="action-row" @click="router.push(`/lists/${menuList.id}/courses`)">
          <span class="ico">🛒</span> Partir en courses
        </button>
        <button class="action-row" @click="duplicate">
          <span class="ico">📋</span> Dupliquer pour de nouvelles courses
        </button>
        <button class="action-row" @click="startRename">
          <span class="ico">✏️</span> Renommer
        </button>
        <button class="action-row is-danger" @click="confirmingDelete = true">
          <span class="ico">🗑️</span> Supprimer
        </button>
      </template>
    </SheetModal>
  </div>
</template>

<style scoped>
.list-card {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 16px;
  margin-bottom: 12px;
}

.list-card:active {
  transform: scale(0.98);
}

.list-card-main {
  flex: 1;
  min-width: 0;
}

.list-card-name {
  font-family: var(--font-display);
  font-variation-settings: 'opsz' 40, 'SOFT' 100, 'WONK' 1;
  font-size: 20px;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.list-card-meta {
  color: var(--ink-soft);
  font-size: 13px;
  margin-top: 3px;
}

.progress-track {
  height: 5px;
  border-radius: 3px;
  background: var(--green-soft);
  margin-top: 10px;
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  border-radius: 3px;
  background: var(--green);
  transition: width 0.4s cubic-bezier(0.2, 0.7, 0.3, 1);
}

.list-card-menu {
  box-shadow: none;
  border: none;
  font-size: 22px;
  color: var(--ink-soft);
}

.confirm-text {
  color: var(--ink-soft);
  font-size: 15px;
  line-height: 1.5;
  padding: 4px 4px 8px;
}

.suggest {
  margin-bottom: 16px;
}

.suggest-label {
  color: var(--ink-soft);
  font-size: 13px;
  margin-bottom: 8px;
}

.suggest-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  max-height: 220px;
  overflow-y: auto;
}

.chip {
  padding: 8px 12px;
  border: 1.5px solid var(--line);
  border-radius: 999px;
  background: var(--paper);
  font-size: 14px;
  font-weight: 500;
  transition: transform 0.12s, background 0.15s, border-color 0.15s;
}

.chip:active {
  transform: scale(0.94);
}

.chip.is-on {
  background: var(--green-soft);
  border-color: var(--green);
  color: var(--green-deep);
}

.app-version {
  text-align: center;
  color: var(--ink-soft);
  font-size: 11px;
  opacity: 0.5;
  margin-top: 12px;
  letter-spacing: 0.02em;
}
</style>
