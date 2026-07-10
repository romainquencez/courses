<script setup>
import { ref, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { api } from '../api.js'
import { parsePriceToCents, formatCents, centsToInput } from '../price.js'
import SheetModal from '../components/SheetModal.vue'

const router = useRouter()
const products = ref([])
const sections = ref([])

const editing = ref(null)
const editName = ref('')
const editSection = ref(null)
const editPrice = ref('')

async function load() {
  const [p, s] = await Promise.all([api.products.all(), api.sections.all()])
  products.value = p
  sections.value = s
}

onMounted(load)

function openEdit(product) {
  editing.value = product
  editName.value = product.name
  editSection.value = product.section_id
  editPrice.value = centsToInput(product.price_cents)
}

async function saveEdit() {
  if (!editName.value.trim()) return
  await api.products.update(editing.value.id, {
    name: editName.value.trim(),
    section_id: editSection.value,
    price_cents: parsePriceToCents(editPrice.value)
  })
  editing.value = null
  await load()
}
</script>

<template>
  <div class="page">
    <header class="page-head">
      <button class="btn-round" aria-label="Retour" @click="router.push('/')">←</button>
      <h1 class="page-title">Produits</h1>
    </header>

    <p class="subtitle" style="margin-bottom: 14px">
      Du plus utilisé au moins utilisé. Modifier un produit s'applique à toutes les listes.
    </p>

    <div v-if="products.length === 0" class="empty">
      <span class="glyph">🏷️</span>
      Aucun produit pour l'instant.<br />
      Ajoutez des articles à une liste pour les retrouver ici.
    </div>

    <div v-else class="card">
      <button
        v-for="product in products"
        :key="product.id"
        class="product-row"
        @click="openEdit(product)"
      >
        <span class="product-name">{{ product.name }}</span>
        <span v-if="product.price_cents != null" class="product-price">
          {{ formatCents(product.price_cents) }}
        </span>
        <span class="product-count">
          {{ product.list_count }} liste{{ product.list_count > 1 ? 's' : '' }}
        </span>
        <span class="product-chevron">›</span>
      </button>
    </div>

    <SheetModal v-if="editing" title="Modifier le produit" @close="editing = null">
      <div class="field">
        <label for="edit-product-name">Nom</label>
        <input id="edit-product-name" v-model="editName" autocomplete="off" />
      </div>
      <div class="field">
        <label for="edit-product-price">Prix (€)</label>
        <input
          id="edit-product-price"
          v-model="editPrice"
          placeholder="ex. 2,50"
          inputmode="decimal"
          autocomplete="off"
        />
      </div>
      <div class="field">
        <label for="edit-product-section">Rayon</label>
        <select id="edit-product-section" v-model="editSection">
          <option :value="null">Sans rayon</option>
          <option v-for="s in sections" :key="s.id" :value="s.id">{{ s.name }}</option>
        </select>
      </div>
      <div class="sheet-actions">
        <button class="btn-cancel" @click="editing = null">Annuler</button>
        <button class="btn-primary" @click="saveEdit">Enregistrer</button>
      </div>
    </SheetModal>
  </div>
</template>

<style scoped>
.product-row {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 14px 16px;
  border-bottom: 1px solid var(--line);
  font-size: 16px;
  text-align: left;
}

.product-row:last-child {
  border-bottom: none;
}

.product-name {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
  font-weight: 500;
}

.product-price {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 14px;
  color: var(--ink-soft);
  flex-shrink: 0;
}

.product-count {
  color: var(--green-deep);
  font-size: 13px;
  font-weight: 600;
  background: var(--green-soft);
  border-radius: 8px;
  padding: 3px 8px;
  flex-shrink: 0;
}

.product-chevron {
  color: var(--ink-faint);
  font-size: 20px;
}
</style>
