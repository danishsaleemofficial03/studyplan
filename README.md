# StudyFlow
Needs Node 18 or newer.

## Firebase console (project studyflow-cdae5)
1. Authentication > Sign-in method: enable Email/Password.
2. Firestore Database: create it, then paste `firestore.rules` into Rules and publish.
3. Project settings > Service accounts > Generate new private key.
   Save it as `server/serviceAccountKey.json`. Never commit or share it.

## Run
Terminal 1: `cd server && npm install && npm start`
Terminal 2: `cd client && npm install && npm run dev`, then open http://localhost:5173

## First admin
Sign up in the app, then run `cd server && npm run make-admin -- you@example.com`.
Sign out and back in. An "Admin view" button appears.
