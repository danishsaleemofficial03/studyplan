import { auth } from './admin.js'
const user = await auth.getUserByEmail(process.argv[2])
await auth.setCustomUserClaims(user.uid, { admin: true })
console.log(user.email, 'is now an admin. Sign out and in again.')
