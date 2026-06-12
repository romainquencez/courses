<script setup>
defineProps({ on: Boolean })
</script>

<template>
  <span class="check" :class="{ 'is-on': on }">
    <svg viewBox="0 0 24 24"><path d="M5 13l5 5 9-11" /></svg>
  </span>
</template>
