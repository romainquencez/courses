<script setup>
import { toastMessage } from '../composables/useToast.js'
</script>

<template>
  <Teleport to="body">
    <div v-if="toastMessage" class="toast">{{ toastMessage }}</div>
  </Teleport>
</template>
