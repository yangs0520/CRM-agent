// G9 CRM dedicated screen (kit 0.12.7, PRD R17 G안 — https://g9-crm.web.app): Google sign-in through Firebase
// Authentication. build_web.mjs bundles this file with @firebase/app + @firebase/auth into dist/auth.js at kit build
// time (same origin — no CDN script). The page (Index.html) uses window.G9_WEB_AUTH:
//   ready()        → the signed-in address, or null (after a redirect sign-in comes back)
//   signIn()       → Google account picker in a popup (select_account); a blocked popup becomes a full-page redirect
//   signOut()      → signs out of this site (the next visit asks again)
//   token(force)   → the Firebase ID token (1 hour; renewed by the SDK, `force` renews now) or null
//   email()        → the signed-in address or null
// authDomain = this site's own address: Firebase Hosting serves /__/auth/handler on every site, so sign-in stays on
// this origin (Safari · Chrome third-party storage blocking does not apply — Firebase's recommended setup). The web
// config (API key, project) comes from Hosting's reserved /__/firebase/init.json — public values, not secrets.
import { initializeApp } from '@firebase/app';
import { GoogleAuthProvider, getAuth, getRedirectResult, signInWithPopup, signInWithRedirect, signOut } from '@firebase/auth';

let auth = null;
let starting = null;
const google = new GoogleAuthProvider();
google.setCustomParameters({ prompt: 'select_account' });

async function start() {
  const res = await fetch('/__/firebase/init.json', { cache: 'no-store' });
  if (!res.ok) throw new Error(`Firebase 설정(/__/firebase/init.json)을 읽지 못했습니다 (${res.status})`);
  const cfg = await res.json();
  if (!cfg || typeof cfg.apiKey !== 'string' || typeof cfg.projectId !== 'string') throw new Error('Firebase 설정이 비어 있습니다');
  const app = initializeApp({ apiKey: cfg.apiKey, projectId: cfg.projectId, authDomain: window.location.host, ...(cfg.appId ? { appId: cfg.appId } : {}) }, 'g9-crm');
  auth = getAuth(app);
  auth.languageCode = 'ko';
  // a sign-in that went by redirect (popup blocked) comes back here; a failure is shown on the sign-in page by the next try
  await getRedirectResult(auth).catch(() => null);
  await auth.authStateReady();
  return auth;
}

window.G9_WEB_AUTH = {
  async ready() {
    await (starting ??= start());
    return auth.currentUser ? auth.currentUser.email : null;
  },
  async signIn() {
    await (starting ??= start());
    try {
      await signInWithPopup(auth, google);
    } catch (e) {
      const code = e && typeof e === 'object' && 'code' in e ? String(e.code) : '';
      if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
        await signInWithRedirect(auth, google);
        return;
      }
      throw e;
    }
  },
  async signOut() {
    if (auth) await signOut(auth);
  },
  async token(force) {
    return auth && auth.currentUser ? auth.currentUser.getIdToken(!!force) : null;
  },
  email() {
    return auth && auth.currentUser ? auth.currentUser.email : null;
  },
};
