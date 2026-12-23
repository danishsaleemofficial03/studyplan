import { readFileSync } from 'fs'
import { initializeApp, cert } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
initializeApp({ credential: cert(JSON.parse(readFileSync(new URL('./serviceAccountKey.json', import.meta.url)))) })
export const auth = getAuth()
