<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../api.js'
import { useListSync } from '../composables/useListSync.js'
import { showToast } from '../composables/useToast.js'
import { parsePriceToCents, formatCents, centsToInput } from '../price.js'
import SheetModal from '../components/SheetModal.vue'

const route = useRoute()
const router = useRouter()
const listId = Number(route.params.id)

const list = ref(null)
const sections = ref([])

const newItemName = ref('')
const newItemQty = ref('')
const newItemPrice = ref('')
const newItemSection = ref(null)
const nameInput = ref(null)

const editingItem = ref(null)
const editName = ref('')
const editQty = ref('')
const editPrice = ref('')
const editSection = ref(null)

async function load() {
  try {
    const [l, s] = await Promise.all([api.lists.one(listId), api.sections.all()])
    list.value = l
    sections.value = s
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
useListSync(listId, load)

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

// Total des prix saisis ; null si aucun article n'a de prix.
const totalCents = computed(() => {
  const priced = list.value?.items.filter((i) => i.price_cents != null) ?? []
  if (priced.length === 0) return null
  return priced.reduce((sum, i) => sum + i.price_cents, 0)
})

async function addItem() {
  const name = newItemName.value.trim()
  if (!name) return
  await api.items.create(listId, {
    name,
    quantity: newItemQty.value.trim(),
    section_id: newItemSection.value,
    price_cents: parsePriceToCents(newItemPrice.value)
  })
  newItemName.value = ''
  newItemQty.value = ''
  newItemPrice.value = ''
  nameInput.value?.focus()
  await load()
}

function openEdit(item) {
  editingItem.value = item
  editName.value = item.name
  editQty.value = item.quantity
  editPrice.value = centsToInput(item.price_cents)
  editSection.value = item.section_id
}

async function saveEdit() {
  if (!editName.value.trim()) return
  // Nom, rayon et prix vivent sur le produit (propagés à toutes les listes) ;
  // seule la quantité est propre à l'article.
  await api.products.update(editingItem.value.product_id, {
    name: editName.value.trim(),
    section_id: editSection.value,
    price_cents: parsePriceToCents(editPrice.value)
  })
  await api.items.update(editingItem.value.id, { quantity: editQty.value.trim() })
  editingItem.value = null
  await load()
}

async function removeItem() {
  await api.items.remove(editingItem.value.id)
  editingItem.value = null
  showToast('Article supprimé')
  await load()
}
</script>

<template>
  <div v-if="list" class="page">
    <header class="page-head">
      <button class="btn-round" aria-label="Retour" @click="router.push('/')">←</button>
      <div style="flex: 1; min-width: 0">
        <h1 class="page-title" style="font-size: 26px">{{ list.name }}</h1>
        <p class="subtitle">{{ list.items.length }} article{{ list.items.length > 1 ? 's' : '' }}</p>
      </div>
    </header>

    <!-- Ajout rapide -->
    <form class="card add-form" @submit.prevent="addItem">
      <div class="add-row">
        <input
          ref="nameInput"
          v-model="newItemName"
          placeholder="Ajouter un article…"
          autocomplete="off"
          enterkeyhint="done"
        />
        <input v-model="newItemQty" class="qty" placeholder="Qté" autocomplete="off" />
      </div>
      <div class="add-row">
        <select v-model="newItemSection">
          <option :value="null">Sans rayon</option>
          <option v-for="s in sections" :key="s.id" :value="s.id">{{ s.name }}</option>
        </select>
        <input
          v-model="newItemPrice"
          class="price"
          placeholder="Prix €"
          inputmode="decimal"
          autocomplete="off"
        />
        <button type="submit" class="add-btn" aria-label="Ajouter">＋</button>
      </div>
    </form>

    <div v-if="list.items.length === 0" class="empty">
      <span class="glyph">✏️</span>
      Ajoutez les articles à acheter,<br />ils seront rangés par rayon.
    </div>

    <template v-for="group in groups" :key="group.name">
      <h3 class="section-label">{{ group.name }}</h3>
      <div class="card">
        <button
          v-for="item in group.items"
          :key="item.id"
          class="item-row"
          @click="openEdit(item)"
        >
          <span class="item-name" :class="{ done: item.checked }">{{ item.name }}</span>
          <span v-if="item.quantity" class="item-qty">{{ item.quantity }}</span>
          <span v-if="item.price_cents != null" class="item-price">{{ formatCents(item.price_cents) }}</span>
          <span class="item-chevron">›</span>
        </button>
      </div>
    </template>

    <div v-if="totalCents !== null" class="card total-row">
      <span class="total-label">Total</span>
      <span class="total-amount">{{ formatCents(totalCents) }}</span>
    </div>

    <div class="bottom-bar">
      <button class="btn-primary" @click="router.push(`/lists/${listId}/courses`)">
        🛒 Partir en courses
      </button>
    </div>

    <!-- Édition d'un article -->
    <SheetModal v-if="editingItem" title="Modifier l'article" @close="editingItem = null">
      <div class="field">
        <label for="edit-name">Nom</label>
        <input id="edit-name" v-model="editName" autocomplete="off" />
      </div>
      <div class="field">
        <label for="edit-qty">Quantité</label>
        <input id="edit-qty" v-model="editQty" placeholder="ex. 2, 500 g…" autocomplete="off" />
      </div>
      <div class="field">
        <label for="edit-price">Prix (€)</label>
        <input
          id="edit-price"
          v-model="editPrice"
          placeholder="ex. 2,50"
          inputmode="decimal"
          autocomplete="off"
        />
      </div>
      <div class="field">
        <label for="edit-section">Rayon</label>
        <select id="edit-section" v-model="editSection">
          <option :value="null">Sans rayon</option>
          <option v-for="s in sections" :key="s.id" :value="s.id">{{ s.name }}</option>
        </select>
      </div>
      <div class="sheet-actions">
        <button class="btn-danger" @click="removeItem">Supprimer</button>
        <button class="btn-primary" @click="saveEdit">Enregistrer</button>
      </div>
    </SheetModal>
  </div>
</template>

<style scoped>
.add-form {
  padding: 12px;
  margin-bottom: 6px;
}

.add-row {
  display: flex;
  gap: 8px;
}

.add-row + .add-row {
  margin-top: 8px;
}

.add-row input,
.add-row select {
  flex: 1;
  min-width: 0;
  padding: 12px 14px;
  border: 1.5px solid var(--line);
  border-radius: 14px;
  background: var(--paper);
  outline: none;
  appearance: none;
  -webkit-appearance: none;
}

.add-row input:focus,
.add-row select:focus {
  border-color: var(--green);
}

.add-row .qty {
  flex: 0 0 76px;
}

.add-row .price {
  flex: 0 0 84px;
  font-family: var(--font-mono);
}

.add-btn {
  flex: 0 0 48px;
  border-radius: 14px;
  background: var(--green);
  color: #fff;
  font-size: 22px;
  font-weight: 600;
  transition: transform 0.15s;
}

.add-btn:active {
  transform: scale(0.92);
}

.item-row {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 14px 16px;
  border-bottom: 1px solid var(--line);
  font-size: 16px;
  text-align: left;
}

.item-row:last-child {
  border-bottom: none;
}

.item-name {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
  font-weight: 500;
}

.item-name.done {
  color: var(--ink-faint);
  text-decoration: line-through;
}

.item-qty {
  color: var(--green-deep);
  font-size: 14px;
  font-weight: 600;
  background: var(--green-soft);
  border-radius: 8px;
  padding: 3px 8px;
  flex-shrink: 0;
}

.item-chevron {
  color: var(--ink-faint);
  font-size: 20px;
}

.item-price {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 14px;
  color: var(--ink-soft);
  flex-shrink: 0;
}

.total-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px;
  margin-top: 10px;
}

.total-label {
  font-weight: 600;
}

.total-amount {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  font-size: 17px;
  color: var(--green-deep);
}
</style>
