import express from 'express'
import cors from 'cors'
import dotenv from 'dotenv'
import { existsSync, readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { resolve } from 'path'
import { initializeApp, cert, getApps } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'

dotenv.config({ path: fileURLToPath(new URL('./.env', import.meta.url)) })

const app = express()
const frontendOrigins = (process.env.FRONTEND_URL || '')
  .split(',')
  .map(origin => origin.trim().replace(/\/$/, ''))
  .filter(Boolean)
app.use(cors({
  origin(origin, callback) {
    if (!origin) return callback(null, true)
    const allowed = ['http://localhost:5173', 'http://127.0.0.1:5173', ...frontendOrigins]
    callback(null, allowed.includes(origin.replace(/\/$/, '')))
  },
  credentials: true
}))
app.use(express.json())

function loadServiceAccount() {
  const keyPath = fileURLToPath(new URL('./serviceAccountKey.json', import.meta.url))
  if (existsSync(keyPath)) {
    try {
      const contents = readFileSync(keyPath, 'utf8').trim()
      if (contents) return JSON.parse(contents)
    } catch (error) {
      throw new Error(`Invalid serviceAccountKey.json: ${error.message}`)
    }
  }

  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    try {
      return JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON)
    } catch (error) {
      throw new Error(`Invalid FIREBASE_SERVICE_ACCOUNT_JSON: ${error.message}`)
    }
  }

  const projectId = process.env.FIREBASE_PROJECT_ID
  const clientEmail = process.env.CLIENT_EMAIL
  const privateKey = process.env.PRIVATE_KEY?.replace(/\\n/g, '\n')
  if (projectId || clientEmail || privateKey) {
    if (!projectId || !clientEmail || !privateKey) {
      throw new Error('FIREBASE_PROJECT_ID, CLIENT_EMAIL, and PRIVATE_KEY must all be set')
    }
    return { project_id: projectId, client_email: clientEmail, private_key: privateKey }
  }

  throw new Error('Configure Firebase using server/serviceAccountKey.json or server/.env')
}

const serviceAccount = loadServiceAccount()
if (!getApps().length) initializeApp({ credential: cert(serviceAccount) })

const auth = getAuth()
const db = getFirestore()
const tasks = db.collection('tasks')

async function authenticate(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '')
  if (!token) return res.status(401).json({ error: 'Sign in again' })

  try {
    req.user = await auth.verifyIdToken(token, true)
    next()
  } catch {
    res.status(401).json({ error: 'Sign in again' })
  }
}

function validateTask(body, partial = false) {
  const allowed = ['title', 'description', 'course', 'type', 'priority', 'due', 'done', 'completedAt']
  const data = {}

  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(body, key)) data[key] = body[key]
  }
  if (!partial && Object.keys(data).length === 0) return { error: 'Task data is required' }

  if (data.title !== undefined) {
    if (typeof data.title !== 'string' || !data.title.trim()) return { error: 'Title is required' }
    data.title = data.title.trim()
  }
  if (data.description !== undefined && typeof data.description !== 'string') {
    return { error: 'Description must be a string' }
  }
  if (data.course !== undefined) {
    if (typeof data.course !== 'string' || !data.course.trim()) return { error: 'Course is required' }
    data.course = data.course.trim()
  }
  if (data.due !== undefined) {
    if (typeof data.due !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data.due)) return { error: 'Due date must use YYYY-MM-DD' }
  }
  if (data.done !== undefined && typeof data.done !== 'boolean') return { error: 'Done must be a boolean' }
  if (data.completedAt !== undefined && data.completedAt !== null && typeof data.completedAt !== 'number') {
    return { error: 'completedAt must be a timestamp or null' }
  }
  if (data.priority !== undefined && !['High', 'Medium', 'Low'].includes(data.priority)) return { error: 'Invalid priority' }
  if (data.type !== undefined && !['Assignment', 'Lab', 'Exam Prep', 'Exam', 'Project'].includes(data.type)) return { error: 'Invalid task type' }

  return { data }
}

app.get('/api/health', (_req, res) => res.json({ ok: true }))
app.use('/api/tasks', authenticate)

async function adminOnly(req, res, next) {
  try {
    req.user = await auth.verifyIdToken((req.headers.authorization || '').replace(/^Bearer\s+/i, ''), true)
    if (!req.user.admin) return res.status(403).json({ error: 'Admins only' })
    next()
  } catch {
    res.status(401).json({ error: 'Sign in again' })
  }
}

app.get('/api/users', adminOnly, async (req, res) => {
  try {
    const { users } = await auth.listUsers(1000)
    res.json(users.map(user => ({
      uid: user.uid,
      email: user.email,
      name: user.displayName,
      disabled: user.disabled,
      admin: !!user.customClaims?.admin
    })))
  } catch (error) {
    res.status(500).json({ error: error.message || 'Failed to fetch users' })
  }
})

app.patch('/api/users/:uid', adminOnly, async (req, res) => {
  const { uid } = req.params
  const { admin, disabled } = req.body
  if (uid === req.user.uid) return res.status(400).json({ error: 'You cannot change your own account' })

  try {
    if (typeof admin === 'boolean') await auth.setCustomUserClaims(uid, { admin })
    if (typeof disabled === 'boolean') await auth.updateUser(uid, { disabled })
    await auth.revokeRefreshTokens(uid)
    await db.collection('auditLog').add({
      action: 'user.updated',
      actorUid: req.user.uid,
      targetUid: uid,
      changes: { admin, disabled },
      createdAt: Date.now()
    })
    res.json({ ok: true })
  } catch (error) {
    res.status(500).json({ error: error.message || 'Failed to update user' })
  }
})

app.post('/api/users/invite', adminOnly, async (req, res) => {
  const { email, name, admin: makeAdmin } = req.body || {}
  if (typeof email !== 'string' || !email.trim()) return res.status(400).json({ error: 'Email is required' })
  try {
    const user = await auth.createUser({
      email: email.trim(),
      displayName: typeof name === 'string' ? name.trim() : undefined
    })
    if (makeAdmin === true) await auth.setCustomUserClaims(user.uid, { admin: true })
    await db.collection('auditLog').add({
      action: 'user.invited', actorUid: req.user.uid, targetUid: user.uid,
      changes: { email: email.trim(), admin: makeAdmin === true }, createdAt: Date.now()
    })
    res.status(201).json({ uid: user.uid, email: user.email, name: user.displayName, admin: makeAdmin === true })
  } catch (error) {
    res.status(500).json({ error: error.message || 'Failed to invite user' })
  }
})

app.get('/api/admin/summary', adminOnly, async (_req, res) => {
  try {
    const snapshot = await tasks.get()
    let completed = 0
    snapshot.forEach(doc => {
      if (doc.data().done) completed += 1
    })
    res.json({ tasks: snapshot.size, completed, pending: snapshot.size - completed })
  } catch (error) {
    res.status(500).json({ error: error.message || 'Failed to fetch admin summary' })
  }
})

app.post('/api/courses', adminOnly, async (req, res) => {
  const { code, name } = req.body || {}
  if (typeof code !== 'string' || !code.trim() || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'Course code and name are required' })
  }
  try {
    const doc = await db.collection('courses').add({ code: code.trim(), name: name.trim() })
    await db.collection('auditLog').add({
      action: 'course.created', actorUid: req.user.uid, targetId: doc.id,
      changes: { code: code.trim(), name: name.trim() }, createdAt: Date.now()
    })

    app.put('/api/courses/:id', adminOnly, async (req, res) => {
      const { code, name } = req.body || {}
      if (typeof code !== 'string' || !code.trim() || typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ error: 'Course code and name are required' })
      }
      try {
        const ref = db.collection('courses').doc(req.params.id)
        const existing = await ref.get()
        if (!existing.exists) return res.status(404).json({ error: 'Course not found' })
        await ref.update({ code: code.trim(), name: name.trim() })
        await db.collection('auditLog').add({
          action: 'course.updated', actorUid: req.user.uid, targetId: req.params.id,
          changes: { code: code.trim(), name: name.trim() }, createdAt: Date.now()
        })
        res.json({ id: req.params.id, code: code.trim(), name: name.trim() })
      } catch (error) {
        res.status(500).json({ error: error.message || 'Failed to update course' })
      }
    })
    res.status(201).json({ id: doc.id, code: code.trim(), name: name.trim() })
  } catch (error) {
    res.status(500).json({ error: error.message || 'Failed to create course' })
  }
})

app.delete('/api/courses/:id', adminOnly, async (req, res) => {
  try {
    const ref = db.collection('courses').doc(req.params.id)
    const doc = await ref.get()
    if (!doc.exists) return res.status(404).json({ error: 'Course not found' })
    await ref.delete()
    await db.collection('auditLog').add({
      action: 'course.deleted', actorUid: req.user.uid, targetId: req.params.id,
      changes: { code: doc.data().code, name: doc.data().name }, createdAt: Date.now()
    })
    res.json({ id: req.params.id, deleted: true })
  } catch (error) {
    res.status(500).json({ error: error.message || 'Failed to delete course' })
  }
})

app.get('/api/settings', adminOnly, async (_req, res) => {
  try {
    const doc = await db.collection('platform').doc('settings').get()
    res.json(doc.exists ? doc.data() : { maintenanceMode: false, inviteEnabled: true, defaultPriority: 'Medium' })
  } catch (error) {
    res.status(500).json({ error: error.message || 'Failed to fetch platform settings' })
  }
})

app.put('/api/settings', adminOnly, async (req, res) => {
  const allowed = ['maintenanceMode', 'inviteEnabled', 'defaultPriority']
  const data = {}
  for (const key of allowed) if (Object.prototype.hasOwnProperty.call(req.body || {}, key)) data[key] = req.body[key]
  if (Object.keys(data).length === 0) return res.status(400).json({ error: 'Platform settings are required' })
  if (data.defaultPriority !== undefined && !['High', 'Medium', 'Low'].includes(data.defaultPriority)) {
    return res.status(400).json({ error: 'Invalid default priority' })
  }
  try {
    await db.collection('platform').doc('settings').set(data, { merge: true })
    await db.collection('auditLog').add({
      action: 'settings.updated', actorUid: req.user.uid, changes: data, createdAt: Date.now()
    })
    res.json(data)
  } catch (error) {
    res.status(500).json({ error: error.message || 'Failed to update platform settings' })
  }
})

app.get('/api/audit', adminOnly, async (_req, res) => {
  try {
    const snapshot = await db.collection('auditLog').orderBy('createdAt', 'desc').limit(50).get()
    res.json(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })))
  } catch (error) {
    res.status(500).json({ error: error.message || 'Failed to fetch audit log' })
  }
})

app.get('/api/tasks', async (req, res) => {
  try {
    const snapshot = await tasks.where('uid', '==', req.user.uid).get()
    const rows = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }))
    rows.sort((a, b) => String(a.due || '').localeCompare(String(b.due || '')))
    res.json(rows)
  } catch (error) {
    res.status(500).json({ error: error.message || 'Failed to fetch tasks' })
  }
})

app.get('/api/tasks/:id', async (req, res) => {
  try {
    const doc = await tasks.doc(req.params.id).get()
    if (!doc.exists) return res.status(404).json({ error: 'Task not found' })
    const task = doc.data()
    if (task.uid !== req.user.uid && !req.user.admin) return res.status(404).json({ error: 'Task not found' })
    res.json({ id: doc.id, ...task })
  } catch (error) {
    res.status(500).json({ error: error.message || 'Failed to fetch task' })
  }
})

app.post('/api/tasks', async (req, res) => {
  const result = validateTask(req.body || {})
  if (result.error) return res.status(400).json({ error: result.error })
  if (!result.data.title || !result.data.course || !result.data.due) return res.status(400).json({ error: 'Title, course, and due date are required' })

  try {
    const data = {
      ...result.data,
      uid: req.user.uid,
      done: result.data.done ?? false,
      createdAt: result.data.createdAt ?? Date.now()
    }
    delete data.completedAt
    const doc = await tasks.add(data)
    res.status(201).json({ id: doc.id, ...data })
  } catch (error) {
    res.status(500).json({ error: error.message || 'Failed to create task' })
  }
})

async function updateTask(req, res) {
  const result = validateTask(req.body || {}, true)
  if (result.error) return res.status(400).json({ error: result.error })
  if (Object.keys(result.data).length === 0) return res.status(400).json({ error: 'Task data is required' })

  try {
    const ref = tasks.doc(req.params.id)
    const doc = await ref.get()
    if (!doc.exists) return res.status(404).json({ error: 'Task not found' })
    if (doc.data().uid !== req.user.uid && !req.user.admin) return res.status(404).json({ error: 'Task not found' })

    const data = { ...result.data, updatedAt: Date.now() }
    await ref.update(data)
    res.json({ id: doc.id, ...doc.data(), ...data })
  } catch (error) {
    res.status(500).json({ error: error.message || 'Failed to update task' })
  }
}

app.put('/api/tasks/:id', updateTask)
app.patch('/api/tasks/:id', updateTask)

app.delete('/api/tasks/:id', async (req, res) => {
  try {
    const ref = tasks.doc(req.params.id)
    const doc = await ref.get()
    if (!doc.exists) return res.status(404).json({ error: 'Task not found' })
    if (doc.data().uid !== req.user.uid && !req.user.admin) return res.status(404).json({ error: 'Task not found' })
    await ref.delete()
    res.json({ id: doc.id, deleted: true })
  } catch (error) {
    res.status(500).json({ error: error.message || 'Failed to delete task' })
  }
})

app.use((error, _req, res, _next) => {
  if (error instanceof SyntaxError) return res.status(400).json({ error: 'Invalid JSON body' })
  res.status(500).json({ error: error.message || 'Server error' })
})

export { app }

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const port = Number(process.env.PORT) || 4000
  app.listen(port, () => console.log(`API on http://localhost:${port}`))
}
