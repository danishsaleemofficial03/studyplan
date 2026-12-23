import { initializeApp } from 'firebase/app'
import { getAuth } from 'firebase/auth'
import { getFirestore } from 'firebase/firestore'
const app = initializeApp({
  apiKey: "AIzaSyAIeUHssrhfS9ETZgDA6np8evEEhVja5ls",
  authDomain: "studyflow-cdae5.firebaseapp.com",
  projectId: "studyflow-cdae5",
  storageBucket: "studyflow-cdae5.firebasestorage.app",
  messagingSenderId: "222250012177",
  appId: "1:222250012177:web:11063ab07ab14a2e83ebb0"
})
export const auth = getAuth(app)
export const db = getFirestore(app)
