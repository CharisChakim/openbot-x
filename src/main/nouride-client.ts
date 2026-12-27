import { dialog, safeStorage } from "electron";
import { createNourideControl } from "./nouride-control";

export function createNourideClient(directory: string) {
  return createNourideControl(directory, {
    available: () =>
      safeStorage.isEncryptionAvailable() &&
      (process.platform !== "linux" || safeStorage.getSelectedStorageBackend() !== "basic_text"),
    encrypt: (value) => safeStorage.encryptString(value),
    decrypt: (value) => safeStorage.decryptString(value),
    choosePath: async (defaultPath) => {
      const result = await dialog.showSaveDialog({ defaultPath });
      return result.canceled ? undefined : result.filePath;
    },
  });
}

export type NourideClient = ReturnType<typeof createNourideClient>;
