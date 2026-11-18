/**
 * Uploads ../assets/default-avatar.jpg to Storage at defaults/avatar.jpg — the profile picture
 * shown when a user has not chosen one (users/{uid}.avatarPhotoId == null).
 *
 *   npm run upload:default-avatar -- --emulator   # local Storage emulator (run after `npm run emulators`)
 *   npm run upload:default-avatar                 # dev project; needs `gcloud auth application-default login`
 */
import { initializeApp } from "firebase-admin/app";
import { getStorage } from "firebase-admin/storage";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const PROJECT_ID = process.env.GCLOUD_PROJECT ?? "memora-dev-1589b";
const BUCKET = process.env.STORAGE_BUCKET ?? `${PROJECT_ID}.firebasestorage.app`;
const DESTINATION = "defaults/avatar.jpg"; // = storagePaths.defaultAvatar() in src/contracts/storage.ts

if (process.argv.includes("--emulator")) process.env.FIREBASE_STORAGE_EMULATOR_HOST ??= "127.0.0.1:9199";

const source = join(dirname(fileURLToPath(import.meta.url)), "../../assets/default-avatar.jpg");
initializeApp({ projectId: PROJECT_ID, storageBucket: BUCKET });
await getStorage().bucket().upload(source, {
  destination: DESTINATION,
  contentType: "image/jpeg",
  metadata: { cacheControl: "public, max-age=86400" },
});
console.log(`Uploaded default avatar to gs://${BUCKET}/${DESTINATION}` +
  (process.env.FIREBASE_STORAGE_EMULATOR_HOST ? ` (emulator ${process.env.FIREBASE_STORAGE_EMULATOR_HOST})` : ""));
