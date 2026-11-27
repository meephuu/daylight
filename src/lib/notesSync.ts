import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useQueryClient } from "@tanstack/react-query";

/**
 * Notes can be open in several windows at once: the board in the main window and any note floating on
 * the screen (its own always-on-top window, src-tauri note_float, the /note/:id route). Each window has its
 * own query cache, so a window that changes a note says so, and the others read the notes again.
 */
const EVENT = "notes-changed";

function windowLabel(): string {
  try {
    return getCurrentWindow().label;
  } catch {
    return "main";
  }
}

export function announceNotesChanged(): void {
  emit(EVENT, { from: windowLabel() }).catch(() => {});
}

/** Reads the notes again whenever another window changed one. Mounted once per window. */
export function useNotesSync(): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    const own = windowLabel();
    const unlisten = listen<{ from: string }>(EVENT, (event) => {
      if (event.payload.from === own) return;
      void queryClient.invalidateQueries({ queryKey: ["notes"] });
      void queryClient.invalidateQueries({ queryKey: ["note-image"] });
    }).catch(() => () => {});
    return () => {
      void unlisten.then((stop) => stop());
    };
  }, [queryClient]);
}

/**
 * Whether someone is typing in this note here: this window has the keyboard and one of the note's fields
 * has the focus. (A focused button, or a field in a window that is not in front, does not count.)
 */
export function isTypingIn(root: HTMLElement | null): boolean {
  const active = document.activeElement;
  return (
    root !== null &&
    document.hasFocus() &&
    active instanceof HTMLElement &&
    root.contains(active) &&
    active.matches("input, textarea, [contenteditable='true']")
  );
}

/** How far right and down from the note on the board its floating copy lands (CSS pixels). */
const FLOAT_OFFSET = 14;

/**
 * Opens a note in its own small window that floats on top of other apps, lifted off the board where the
 * note is on screen, a little right and down from it (or brings it forward if it is already floating).
 * The spot is sent in physical screen pixels: with monitors at different scales (125% beside 100%),
 * logical positions land on the wrong screen.
 */
export function floatNote(
  note: { id: number; width: number; height: number; color: string },
  element: HTMLElement | null,
): void {
  void (async () => {
    let x: number | null = null;
    let y: number | null = null;
    try {
      const current = getCurrentWindow();
      const scale = await current.scaleFactor();
      const origin = await current.innerPosition();
      const rect = element?.getBoundingClientRect();
      if (rect) {
        x = Math.round(origin.x + (rect.left + FLOAT_OFFSET) * scale);
        y = Math.round(origin.y + (rect.top + FLOAT_OFFSET) * scale);
      }
    } catch {
      // Falls back to the top-right corner.
    }
    // The paper shows in the note's colour at once, before the note itself has loaded.
    const color = /^#[0-9a-f]{3,8}$/i.test(note.color) ? note.color.slice(1) : "";
    await invoke("note_float", {
      id: note.id,
      open: true,
      width: note.width,
      height: note.height,
      x,
      y,
      query: `color=${color}`,
    });
  })().catch(() => {});
}

export function closeFloatingNote(id: number): void {
  invoke("note_float", { id, open: false, width: 0, height: 0, x: null, y: null, query: null }).catch(() => {});
}
