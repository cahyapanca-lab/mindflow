const DB_NAME = "mindflow-offline";
const DB_VERSION = 1;
const STORE_NAME = "workspace";

// Serialize writes so an older save cannot finish after and overwrite a newer deletion.
let writeQueue = Promise.resolve();

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in globalThis)) {
      reject(new Error("Browser ini tidak mendukung IndexedDB."));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    let settled = false;
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => {
      // A blocked request may still succeed later after another tab closes.
      // Close that late connection because the promise has already rejected.
      if (settled) {
        request.result.close();
        return;
      }
      settled = true;
      resolve(request.result);
    };
    request.onerror = () => {
      if (settled) return;
      settled = true;
      reject(request.error || new Error("Database lokal gagal dibuka."));
    };
    request.onblocked = () => {
      if (settled) return;
      settled = true;
      reject(new Error("Database lokal sedang digunakan tab lain."));
    };
  });
}

export async function readWorkspace() {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).get("primary");
      request.onsuccess = () => resolve(request.result?.value ?? null);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

export function writeWorkspace(value) {
  const snapshot = JSON.parse(JSON.stringify(value));
  const write = async () => {
    const db = await openDatabase();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).put({ id: "primary", value: snapshot, savedAt: Date.now() });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error("Gagal menyimpan data offline."));
        tx.onabort = () => reject(tx.error || new Error("Penyimpanan offline dibatalkan."));
      });
    } finally {
      db.close();
    }
  };
  writeQueue = writeQueue.catch(() => {}).then(write);
  return writeQueue;
}
