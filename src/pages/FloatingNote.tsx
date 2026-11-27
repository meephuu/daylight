import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ArrowUpRight, ListChecks, X } from "lucide-react";
import { NoteBody, type NoteBodyHandle } from "@/components/notes/NoteBody";
import { useNotes, useUpdateNoteText } from "@/hooks/useNotes";
import type { Note } from "@/lib/db/notes";
import { showMainWindow } from "@/lib/miniTimer";
import { readableTextColor } from "@/lib/notes";
import { isTypingIn, useNotesSync } from "@/lib/notesSync";

const SAVE_DELAY_MS = 700;

const BAR_BUTTON = "grid size-6 place-items-center rounded outline-none hover:bg-black/10 focus-visible:ring-2 focus-visible:ring-current/40";

function closeWindow() {
  void getCurrentWindow().close();
}

/** A text note, editable here: saved after a short pause and on blur, like on the board. */
function TextNote({ note }: { note: Note }) {
  const updateText = useUpdateNoteText();
  const [title, setTitle] = useState(note.title);
  const [content, setContent] = useState(note.content);
  const lastSaved = useRef({ title: note.title, content: note.content });
  const saveRef = useRef<() => void>(() => undefined);
  saveRef.current = () => {
    if (title === lastSaved.current.title && content === lastSaved.current.content) return;
    lastSaved.current = { title, content };
    updateText.mutate({ id: note.id, title, content });
  };
  useEffect(() => {
    const timer = setTimeout(() => saveRef.current(), SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [title, content]);
  useEffect(() => {
    const save = () => saveRef.current();
    window.addEventListener("beforeunload", save);
    return () => {
      window.removeEventListener("beforeunload", save);
      save();
    };
  }, []);

  // Edits made on the board come in while nobody is typing here.
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (note.title === lastSaved.current.title && note.content === lastSaved.current.content) return;
    if (isTypingIn(rootRef.current)) return;
    lastSaved.current = { title: note.title, content: note.content };
    setTitle(note.title);
    setContent(note.content);
  }, [note.title, note.content]);

  const bodyRef = useRef<NoteBodyHandle>(null);

  return (
    <Paper
      note={note}
      actions={
        <button type="button" onClick={() => bodyRef.current?.addCheckbox()} className={BAR_BUTTON} aria-label="Add checkbox" title="Add checkbox">
          <ListChecks className="size-3.5" />
        </button>
      }
      onClose={() => {
        saveRef.current();
        closeWindow();
      }}
    >
      <div ref={rootRef} className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <input
          spellCheck={false}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          onBlur={() => saveRef.current()}
          placeholder="Title"
          className="w-full bg-transparent px-3 pt-2.5 text-base font-semibold outline-none placeholder:text-current placeholder:opacity-40"
        />
        <NoteBody ref={bodyRef} content={content} onChange={setContent} onBlur={() => saveRef.current()} />
      </div>
    </Paper>
  );
}

/** The note's paper: its colour, a bar to drag the window by, and the window's own buttons on it. */
function Paper({
  note,
  actions,
  onClose,
  children,
}: {
  note: Note;
  actions?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const ink = readableTextColor(note.color);
  return (
    <div
      className="flex h-full flex-col overflow-hidden rounded-[10px] shadow-[0_2px_8px_rgb(0_0_0/0.35),inset_0_0_0_1px_rgb(0_0_0/0.08)]"
      style={{ backgroundColor: note.color, color: ink }}
    >
      <div data-tauri-drag-region className="flex h-7 shrink-0 cursor-grab items-center justify-end gap-0.5 bg-black/10 px-1 active:cursor-grabbing">
        {actions}
        <button type="button" onClick={showMainWindow} className={BAR_BUTTON} aria-label="Open Daylight" title="Open Daylight">
          <ArrowUpRight className="size-3.5" />
        </button>
        <button type="button" onClick={onClose} className={BAR_BUTTON} aria-label="Close" title="Close (the note stays on the board)">
          <X className="size-3.5" />
        </button>
      </div>
      {children}
    </div>
  );
}

/**
 * A post-it floating on the screen: its own small window, always on top of other apps (src-tauri
 * note_float), opened from a text note's float button on the board (picture notes do not float). It is edited here; the board
 * and this window keep each other up to date (lib/notesSync). Deleting the note closes it.
 */
export default function FloatingNote() {
  const { id } = useParams();
  const noteId = Number(id);
  const [search] = useSearchParams();
  // Sent along by the board, so the paper shows at once while the note loads.
  const hintColor = /^[0-9a-f]{3,8}$/i.test(search.get("color") ?? "") ? `#${search.get("color")}` : "#fde68a";
  const notes = useNotes();
  useNotesSync();
  const note = notes.data?.find((candidate) => candidate.id === noteId) ?? null;

  // A see-through window: only the paper is drawn.
  useLayoutEffect(() => {
    document.documentElement.style.background = "transparent";
    document.body.style.background = "transparent";
  }, []);

  // The note was deleted (on the board): nothing left to show.
  useEffect(() => {
    if (notes.isSuccess && (note === null || note.kind === "image")) closeWindow();
  }, [notes.isSuccess, note]);

  return (
    <div className="h-screen w-screen p-1.5">
      {note === null || note.kind === "image" ? (
        <div
          className="flex h-full flex-col overflow-hidden rounded-[10px] shadow-[0_2px_8px_rgb(0_0_0/0.35),inset_0_0_0_1px_rgb(0_0_0/0.08)]"
          style={{ backgroundColor: hintColor }}
        >
          <div data-tauri-drag-region className="h-7 shrink-0 bg-black/10" />
        </div>
      ) : (
        <TextNote note={note} />
      )}
    </div>
  );
}
