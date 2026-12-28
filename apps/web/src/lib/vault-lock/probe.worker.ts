// Sonde la base avant le worker du coffre : une installation du pool qui échoue appelle removeVfs(), qui tente d'effacer la base.
self.onmessage = async () => {
  let held = false;
  try {
    const root = await navigator.storage.getDirectory();
    const pool = await (await root.getDirectoryHandle(".supernote-vfs")).getDirectoryHandle(".opaque");
    for await (const entry of (pool as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
      if (entry.kind === "file") (await (entry as FileSystemFileHandle).createSyncAccessHandle()).close();
    }
  } catch (err) {
    held = /NoModificationAllowed|InvalidState/.test((err as Error).name);
  }
  self.postMessage(held);
};
