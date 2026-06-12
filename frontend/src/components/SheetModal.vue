<script setup>
defineProps({ title: { type: String, default: '' } })
const emit = defineEmits(['close'])
</script>

<template>
  <Teleport to="body">
    <div class="sheet-backdrop" @click="emit('close')" />
    <div class="sheet">
      <div class="sheet-grip" />
      <h2 v-if="title" class="sheet-title">{{ title }}</h2>
      <slot />
    </div>
  </Teleport>
</template>
