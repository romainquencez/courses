// Saisie et affichage des prix. Stockage en centimes (entier), saisie en euros
// libre (« 2,50 », « 2.50 », « 2 »), affichage au format français.

/** « 2,50 » → 250 ; chaîne vide ou invalide → null. */
export function parsePriceToCents(input) {
  const s = String(input ?? '').trim().replace(/[€\s]/g, '').replace(',', '.')
  if (!s) return null
  const euros = Number(s)
  if (!Number.isFinite(euros) || euros < 0) return null
  return Math.round(euros * 100)
}

/** 250 → « 2,50 € ». */
export function formatCents(cents) {
  return (cents / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' })
}

/** 250 → « 2,50 » (préremplissage d'un champ de saisie). */
export function centsToInput(cents) {
  if (cents == null) return ''
  return (cents / 100).toLocaleString('fr-FR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
    useGrouping: false
  })
}
