import { ref } from 'vue'

export const toastMessage = ref('')
let timer

export function showToast(message, duration = 2200) {
  toastMessage.value = message
  clearTimeout(timer)
  timer = setTimeout(() => {
    toastMessage.value = ''
  }, duration)
}
