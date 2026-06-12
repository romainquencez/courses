<script setup>
import { ref, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { api } from '../api.js'
import { showToast } from '../composables/useToast.js'
import SheetModal from '../components/SheetModal.vue'

const router = useRouter()
const sections = ref([])

const editing = ref(null)
const editName = ref('')
const confirmingDelete = ref(false)
const adding = ref(false)
const newName = ref('')

async function load() {
  sections.value = await api.sections.all()
}

onMounted(load)

function openEdit(section) {
  editing.value = section
  editName.value = section.name
  confirmingDelete.value = false
}

async function saveEdit() {
  if (!editName.value.trim()) return
  await api.sections.update(editing.value.id, { name: editName.value.trim() })
  editing.value = null
  await load()
}

async function removeSection() {
  await api.sections.remove(editing.value.id)
  editing.value = null
  showToast('Rayon supprimé')
  await load()
}

async function addSection() {
  if (!newName.value.trim()) return
  await api.sections.create(newName.value.trim())
  adding.value = false
  newName.value = ''
  await load()
}

async function move(index, delta) {
  const target = index + delta
  if (target < 0 || target >= sections.value.length) return
  const a = sections.value[index]
  const b = sections.value[target]
  await Promise.all([
    api.sections.update(a.id, { position: target }),
    api.sections.update(b.id, { position: index })
  ])
  await load()
}
</script>

<template>
  <div class="page">
    <header class="page-head">
      <button class="btn-round" aria-label="Retour" @click="router.push('/')">←</button>
      <h1 class="page-title">Rayons</h1>
    </header>

    <p class="subtitle" style="margin-bottom: 14px">
      L'ordre des rayons définit l'ordre d'affichage pendant les courses.
    </p>

    <div class="card">
      <div v-for="(section, i) in sections" :key="section.id" class="section-row">
        <button class="section-name" @click="openEdit(section)">{{ section.name }}</button>
        <button
          class="order-btn"
          :disabled="i === 0"
          aria-label="Monter"
          @click="move(i, -1)"
        >
          ↑
        </button>
        <button
          class="order-btn"
          :disabled="i === sections.length - 1"
          aria-label="Descendre"
          @click="move(i, 1)"
        >
          ↓
        </button>
      </div>
    </div>

    <div class="bottom-bar">
      <button class="btn-primary" @click="adding = true">＋ Nouveau rayon</button>
    </div>

    <SheetModal v-if="adding" title="Nouveau rayon" @close="adding = false">
      <div class="field">
        <label for="new-section">Nom (avec un emoji, c'est plus joli !)</label>
        <input id="new-section" v-model="newName" autocomplete="off" @keyup.enter="addSection" />
      </div>
      <div class="sheet-actions">
        <button class="btn-cancel" @click="adding = false">Annuler</button>
        <button class="btn-primary" @click="addSection">Ajouter</button>
      </div>
    </SheetModal>

    <SheetModal v-if="editing" title="Modifier le rayon" @close="editing = null">
      <template v-if="confirmingDelete">
        <p class="confirm-text">
          Supprimer ce rayon ? Les articles concernés passeront « sans rayon ».
        </p>
        <div class="sheet-actions">
          <button class="btn-cancel" @click="confirmingDelete = false">Annuler</button>
          <button class="btn-danger" style="flex: 1" @click="removeSection">Supprimer</button>
        </div>
      </template>
      <template v-else>
        <div class="field">
          <label for="edit-section-name">Nom</label>
          <input id="edit-section-name" v-model="editName" autocomplete="off" @keyup.enter="saveEdit" />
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
.section-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px 6px 16px;
  border-bottom: 1px solid var(--line);
}

.section-row:last-child {
  border-bottom: none;
}

.section-name {
  flex: 1;
  min-width: 0;
  text-align: left;
  font-size: 16px;
  font-weight: 500;
  padding: 10px 0;
  overflow-wrap: anywhere;
}

.order-btn {
  width: 38px;
  height: 38px;
  border-radius: 12px;
  background: var(--paper);
  border: 1px solid var(--line);
  font-size: 16px;
  color: var(--green-deep);
}

.order-btn:disabled {
  opacity: 0.25;
}

.confirm-text {
  color: var(--ink-soft);
  font-size: 15px;
  line-height: 1.5;
  padding: 4px 4px 8px;
}
</style>
