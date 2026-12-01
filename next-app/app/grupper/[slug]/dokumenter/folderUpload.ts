/**
 * A WHOLE FOLDER ONTO THE SHELF — OSO-1144.
 *
 * Two ways a browser hands over a folder: `<input webkitdirectory>` gives a
 * flat list of every file under it, each carrying `webkitRelativePath`
 * ("Materiale/uge 1/plan.pdf"), and a DROPPED folder arrives as a
 * `FileSystemDirectoryEntry` to walk. Both end here as one name and one flat
 * list: the shelf has no subfolders, so a nested folder's files are simply
 * part of the one folder.
 */

/** More than this in one go is refused up front, before anything is uploaded. */
export const MAX_FOLDER_FILES = 100;

/** What an operating system leaves in a folder and nobody meant to share. */
const SYSTEM_FILES = new Set(["thumbs.db", "desktop.ini"]);

/** The files worth uploading: no dotfiles (`.DS_Store`) and no system litter. */
export function shareableFiles(files: File[]): File[] {
  return files.filter((f) => !f.name.startsWith(".") && !SYSTEM_FILES.has(f.name.toLowerCase()));
}

/** The picked folder's own name, off the first file's `webkitRelativePath`. */
export function pickedFolderName(files: File[]): string {
  return files[0]?.webkitRelativePath.split("/")[0] ?? "";
}

/**
 * Every file under a dropped entry. `readEntries` answers in batches (100 in
 * Chrome) and an empty batch is the end, so it is called until one is.
 */
export async function filesUnder(entry: FileSystemEntry): Promise<File[]> {
  if (entry.isFile) {
    return [
      await new Promise<File>((resolve, reject) =>
        (entry as FileSystemFileEntry).file(resolve, reject),
      ),
    ];
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const out: File[] = [];
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
      reader.readEntries(resolve, reject),
    );
    if (batch.length === 0) return out;
    for (const child of batch) out.push(...(await filesUnder(child)));
  }
}
