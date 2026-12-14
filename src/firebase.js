import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore } from "firebase-admin/firestore";

function init() {
    if (getApps().length) return;
    const json = Buffer.from(process.env.FIREBASE_SERVICE_ACCOUNT_BASE64 || "", "base64").toString("utf8");
    initializeApp({ credential: cert(JSON.parse(json)) });
}

export function verifyToken(token) {
    init();
    return getAuth().verifyIdToken(token);
}

// Real-time "signal": client nijer signals/{uid} document listen kore,
// change hole API theke notun data ane. Message Firestore-e rakha hoy na.
export async function notify(uids) {
    init();
    const db = getFirestore();
    const batch = db.batch();
    uids.forEach((uid) => batch.set(db.doc(`signals/${uid}`), { at: FieldValue.serverTimestamp() }));
    try {
        await batch.commit();
    } catch (err) {
        console.error("notify failed:", err.message);
    }
}
