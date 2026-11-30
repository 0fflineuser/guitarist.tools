import {
  canMoveFolder,
  type CustomTabDocument,
  type TabFolder,
} from '../../domain/tabBuilder';

export type DriveDragPayload =
  | { kind: 'folder'; id: string }
  | { kind: 'tab'; id: string };

export const DRIVE_DRAG_MIME = 'application/x-guitarist-drive-item';

/** Serializes a folder or tab drag payload for HTML5 DataTransfer. */
export function serializeDragPayload(payload: DriveDragPayload): string {
  return JSON.stringify(payload);
}

/** Parses a dragged folder or tab payload from HTML5 DataTransfer. */
export function parseDragPayload(dt: DataTransfer): DriveDragPayload | null {
  const raw = dt.getData(DRIVE_DRAG_MIME) || dt.getData('text/plain');
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<DriveDragPayload>;
    if ((parsed.kind === 'folder' || parsed.kind === 'tab') && typeof parsed.id === 'string') {
      return { kind: parsed.kind, id: parsed.id };
    }
    return null;
  } catch {
    return null;
  }
}

/** Checks whether `dragItem` can validly drop into `targetFolderId` (blocking no-ops & folder cycles). */
export function canAcceptDrop(
  dragItem: DriveDragPayload | null,
  targetFolderId: string | null,
  folders: readonly TabFolder[],
  tabs: readonly CustomTabDocument[],
): boolean {
  if (!dragItem) return false;
  if (dragItem.kind === 'folder') {
    return canMoveFolder(folders, dragItem.id, targetFolderId);
  }
  const tab = tabs.find((t) => t.id === dragItem.id);
  return Boolean(tab && tab.folderId !== targetFolderId);
}
