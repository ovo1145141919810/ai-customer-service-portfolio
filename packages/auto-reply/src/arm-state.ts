import { lstat } from "node:fs/promises";

export type AutoReplyArmState = "armed" | "disarmed" | "unready";

export async function readAutoReplyArmState(
  path: string,
): Promise<AutoReplyArmState> {
  try {
    const stats = await lstat(path);
    if (stats.isSymbolicLink() || !stats.isFile()) return "unready";
    return "armed";
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return "disarmed";
    }
    return "unready";
  }
}
