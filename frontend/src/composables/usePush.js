import { ref } from 'vue'
import { deviceId } from '../api.js'

const VAPID_PUBLIC_KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY ?? ''

function b64urlToUint8(s) {
  const t = s.replace(/-/g, '+').replace(/_/g, '/')
  const pad = '='.repeat((4 - (t.length % 4)) % 4)
  const bin = atob(t + pad)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

async function apiPush(path, body) {
  const res = await fetch(`${import.meta.env.VITE_API_URL ?? ''}/api${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': deviceId },
    body: JSON.stringify(body)
  })
  if (!res.ok) throw new Error('push api ' + res.status)
}

export function usePush() {
  const isSupported = ref('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)
  const permission = ref(isSupported.value ? Notification.permission : 'denied')
  const enabled = ref(false)
  const busy = ref(false)

  async function refresh() {
    if (!isSupported.value) return
    const reg = await navigator.serviceWorker.ready
    const sub = await reg.pushManager.getSubscription()
    enabled.value = !!sub
    permission.value = Notification.permission
  }

  async function enable() {
    if (!isSupported.value || busy.value) return
    busy.value = true
    try {
      const perm = await Notification.requestPermission()
      permission.value = perm
      if (perm !== 'granted') return
      const reg = await navigator.serviceWorker.ready
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: b64urlToUint8(VAPID_PUBLIC_KEY)
      })
      const json = sub.toJSON()
      await apiPush('/push/subscribe', { subscription: { endpoint: json.endpoint, keys: json.keys } })
      enabled.value = true
    } finally {
      busy.value = false
    }
  }

  async function disable() {
    if (!isSupported.value || busy.value) return
    busy.value = true
    try {
      const reg = await navigator.serviceWorker.ready
      const sub = await reg.pushManager.getSubscription()
      if (sub) {
        await apiPush('/push/unsubscribe', { endpoint: sub.endpoint })
        await sub.unsubscribe()
      }
      enabled.value = false
    } finally {
      busy.value = false
    }
  }

  return { isSupported, permission, enabled, busy, enable, disable, refresh }
}
