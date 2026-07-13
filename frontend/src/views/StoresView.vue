<script setup>
import { ref, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { api } from '../api.js'
import { showToast } from '../composables/useToast.js'
import SheetModal from '../components/SheetModal.vue'

const router = useRouter()
const stores = ref([])

const editing = ref(null)
const editName = ref('')
const confirmingDelete = ref(false)
const adding = ref(false)
const newName = ref('')

async function load() {
  stores.value = await api.stores.all()
}

onMounted(load)

function openEdit(store) {
  editing.value = store
  editName.value = store.name
  confirmingDelete.value = false
}

async function saveEdit() {
  if (!editName.value.trim()) return
  try {
    await api.stores.update(editing.value.id, { name: editName.value.trim() })
  } catch (err) {
    showToast(err.message)
    return
  }
  editing.value = null
  await load()
}

async function removeStore() {
  await api.stores.remove(editing.value.id)
  editing.value = null
  showToast('Magasin supprimé')
  await load()
}

async function addStore() {
  if (!newName.value.trim()) return
  try {
    await api.stores.create(newName.value.trim())
  } catch (err) {
    showToast(err.message)
    return
  }
  adding.value = false
  newName.value = ''
  await load()
}
</script>

<template>
  <div class="page">
    <header class="page-head">
      <button class="btn-round" aria-label="Retour" @click="router.push('/')">←</button>
      <h1 class="page-title">Magasins</h1>
    </header>

    <div v-if="stores.length === 0" class="empty">
      <span class="glyph">🏬</span>
      Aucun magasin pour l'instant.
    </div>

    <div v-else class="card">
      <div v-for="store in stores" :key="store.id" class="store-row">
        <button class="store-name" @click="openEdit(store)">{{ store.name }}</button>
      </div>
    </div>

    <div class="bottom-bar">
      <button class="btn-primary" @click="adding = true">＋ Nouveau magasin</button>
    </div>

    <SheetModal v-if="adding" title="Nouveau magasin" @close="adding = false">
      <div class="field">
        <label for="new-store">Nom</label>
        <input id="new-store" v-model="newName" autocomplete="off" @keyup.enter="addStore" />
      </div>
      <div class="sheet-actions">
        <button class="btn-cancel" @click="adding = false">Annuler</button>
        <button class="btn-primary" @click="addStore">Ajouter</button>
      </div>
    </SheetModal>

    <SheetModal v-if="editing" title="Modifier le magasin" @close="editing = null">
      <template v-if="confirmingDelete">
        <p class="confirm-text">Supprimer ce magasin ?</p>
        <div class="sheet-actions">
          <button class="btn-cancel" @click="confirmingDelete = false">Annuler</button>
          <button class="btn-danger" style="flex: 1" @click="removeStore">Supprimer</button>
        </div>
      </template>
      <template v-else>
        <div class="field">
          <label for="edit-store-name">Nom</label>
          <input id="edit-store-name" v-model="editName" autocomplete="off" @keyup.enter="saveEdit" />
        </div>
        <div class="sheet-actions">
          <button class="btn-danger" @click="confirmingDelete = true">Supprimer</button>
          <button class="btn-primary" @click="saveEdit">Enregistrer</button>
        </div>
      </template>
    </SheetModal>
  </div>
</template>

<style scoped>
.store-row {
  display: flex;
  align-items: center;
  padding: 6px 16px;
  border-bottom: 1px solid var(--line);
}

.store-row:last-child {
  border-bottom: none;
}

.store-name {
  flex: 1;
  min-width: 0;
  text-align: left;
  font-size: 16px;
  font-weight: 500;
  padding: 10px 0;
  overflow-wrap: anywhere;
}

.confirm-text {
  color: var(--ink-soft);
  font-size: 15px;
  line-height: 1.5;
  padding: 4px 4px 8px;
}
</style>
