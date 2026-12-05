import { File, Paths } from "expo-file-system";
import { buildQrPngBytes } from "./qrPng";

/**
 * Saves a QR code matrix as a PNG into the device photo gallery (Android / iOS).
 *
 * `expo-media-library` is loaded lazily through a Metro-statically-bundled literal
 * `require()` so that screens importing this helper never crash at module evaluation
 * when the native module is missing (e.g. Expo Go or an APK built before the package
 * was added). In that case the save resolves to `"unavailable"` instead of throwing.
 */
export type QrGallerySaveResult = "saved" | "permission_denied" | "unavailable" | "failed";

type MediaLibraryModule = {
  requestPermissionsAsync: (
    writeOnly?: boolean,
    granularPermissions?: ("photo" | "video" | "audio")[]
  ) => Promise<{ granted: boolean }>;
  Asset: { create: (filePath: string) => Promise<unknown> };
};

let cachedMediaLibrary: MediaLibraryModule | null | undefined;

function loadMediaLibrary(): MediaLibraryModule | null {
  if (cachedMediaLibrary !== undefined) {
    return cachedMediaLibrary;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require("expo-media-library") as MediaLibraryModule;
    cachedMediaLibrary =
      mod && typeof mod.requestPermissionsAsync === "function" && mod.Asset ? mod : null;
  } catch {
    cachedMediaLibrary = null;
  }
  return cachedMediaLibrary;
}

export async function saveQrPngToGallery(
  modules: ArrayLike<number>,
  dim: number,
  fileBaseName: string
): Promise<QrGallerySaveResult> {
  const MediaLibrary = loadMediaLibrary();
  if (!MediaLibrary) {
    return "unavailable";
  }

  try {
    const permission = await MediaLibrary.requestPermissionsAsync(true, ["photo"]);
    if (!permission.granted) {
      return "permission_denied";
    }
  } catch {
    return "unavailable";
  }

  let tempFile: File | null = null;
  try {
    const pngBytes = buildQrPngBytes(modules, dim, 12, 4);
    tempFile = new File(Paths.cache, `${fileBaseName}-${Date.now()}.png`);
    tempFile.create({ overwrite: true });
    tempFile.write(pngBytes);
    await MediaLibrary.Asset.create(tempFile.uri);
    return "saved";
  } catch {
    return "failed";
  } finally {
    try {
      if (tempFile?.exists) tempFile.delete();
    } catch {
      // Ignore temp cleanup errors
    }
  }
}
