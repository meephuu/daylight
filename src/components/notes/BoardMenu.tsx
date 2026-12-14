import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { Check, Menu, Pencil, Plus, Trash2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useConfirm } from "@/hooks/useConfirm";
import { useCreateNoteBoard, useDeleteNoteBoard, useNoteImage, useRenameNoteBoard } from "@/hooks/useNotes";
import type { Note, NoteBoard } from "@/lib/db/notes";
import { showToast } from "@/lib/toast";

/** The smallest stretch of board a preview shows, so a board with one note does not zoom in on it. */
const PREVIEW_MIN_WIDTH = 1600;
const PREVIEW_MIN_HEIGHT = 1000;
/** Previews are 16:10. */
const PREVIEW_RATIO = 16 / 10;

const TILE_ACTION =
  "grid size-7 place-items-center rounded-full bg-black/45 text-white/85 outline-none backdrop-blur-md transition-colors hover:bg-black/65 hover:text-white focus-visible:ring-3 focus-visible:ring-ring/50";

const NAME_INPUT =
  "h-8 w-full min-w-0 rounded-[10px] bg-foreground/[0.08] px-2.5 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50";

interface BoardMenuProps {
  boards: NoteBoard[];
  currentId: number | null;
  /** Every note on every board, for the previews and counts. */
  notes: Note[];
  onSelect: (id: number) => void;
}

/** Rough average character widths on a post-it: 15px body text, the title a little larger and bolder. */
const BODY_CHAR_WIDTH = 7.4;
const TITLE_CHAR_WIDTH = 8.6;
/** The post-it's own side padding (px-3 on each side). */
const NOTE_PADDING_X = 24;
/** More lines than any preview can show; the rest would be cut off anyway. */
const MAX_PREVIEW_LINES = 14;

interface PreviewLine {
  /** Length as a share (%) of the note's text width. */
  width: number;
  title: boolean;
}

/**
 * The note's real text as preview lines: the title, then each line of the body (list markers taken off),
 * wrapped roughly where the post-it itself would wrap it, so each bar is as long as that line of text.
 */
function previewLines(note: Note): PreviewLine[] {
  const textWidth = Math.max(40, note.width - NOTE_PADDING_X);
  const lines: PreviewLine[] = [];
  const wrap = (text: string, charWidth: number, title: boolean) => {
    const perLine = Math.max(4, Math.floor(textWidth / charWidth));
    let left = text.trim().length;
    if (left === 0) return;
    while (left > 0 && lines.length < MAX_PREVIEW_LINES) {
      const chars = Math.min(left, perLine);
      // A wrapped line breaks at a word, a little short of the edge.
      const width = left > perLine ? 92 + ((lines.length * 5) % 8) : (chars / perLine) * 100;
      lines.push({ width: Math.max(6, Math.min(100, width)), title });
      left -= chars;
    }
  };
  wrap(note.title, TITLE_CHAR_WIDTH, true);
  for (const raw of note.content.split("\n")) {
    const line = raw.replace(/^\s*(?:[-*]\s+\[[ xX]\]\s*|[-*]\s+|\d+[.)]\s+)/, "");
    if (line.trim() === "") {
      // A blank line keeps its gap, but never at the very top.
      if (lines.length > 0 && lines.length < MAX_PREVIEW_LINES) lines.push({ width: 0, title: false });
      continue;
    }
    wrap(line, BODY_CHAR_WIDTH, false);
  }
  return lines;
}

/**
 * Rounds a length to whole physical pixels (at 125% display scaling a CSS pixel is 1.25 of them), so
 * edges land on the screen's pixel grid instead of being smeared across two pixels.
 */
function snap(value: number): number {
  const ratio = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
  return Math.round(value * ratio) / ratio;
}

/** A text note in miniature: its colour, with soft bars standing in for its text, one per line of it. An empty note stays blank. */
function PreviewText({ note }: { note: Note }) {
  const lines = useMemo(() => previewLines(note), [note]);
  return (
    <div
      className="flex size-full flex-col overflow-hidden"
      style={{ backgroundColor: note.color, gap: BAR_GAP, padding: BAR_INSET }}
    >
      {lines.map((line, index) => (
        <span
          key={index}
          className={`shrink-0 rounded-full ${line.title ? "bg-black/[0.42]" : "bg-black/[0.26]"}`}
          style={{ width: `${line.width}%`, height: BAR_HEIGHT }}
        />
      ))}
    </div>
  );
}

/**
 * The preview's text bars in whole physical pixels: every bar the same height and every gap the same, so
 * no bar lands on half a pixel and draws thicker or fainter than its neighbours.
 */
const BAR_HEIGHT = snap(1);
const BAR_GAP = snap(2);
const BAR_INSET = snap(3);

/** A picture note in miniature: the picture itself (read once, then kept), quiet glass until it loads. */
function PreviewImage({ note }: { note: Note }) {
  const image = useNoteImage(note.id);
  return image.data ? (
    <img src={image.data} alt="" draggable={false} className="size-full object-cover" />
  ) : (
    <div className="size-full bg-foreground/20" />
  );
}

/** A board in miniature: each note at its place, inset from the tile's edges, laid out in whole pixels. */
function BoardPreview({ notes }: { notes: Note[] }) {
  const [area, setArea] = useState<HTMLDivElement | null>(null);
  const [areaWidth, setAreaWidth] = useState(0);
  useEffect(() => {
    if (!area) return;
    const observer = new ResizeObserver(() => setAreaWidth(area.clientWidth));
    observer.observe(area);
    setAreaWidth(area.clientWidth);
    return () => observer.disconnect();
  }, [area]);

  const right = Math.max(PREVIEW_MIN_WIDTH, ...notes.map((note) => note.x + note.width));
  const bottom = Math.max(PREVIEW_MIN_HEIGHT, ...notes.map((note) => note.y + note.height));
  // One scale for both directions, so notes keep their shape.
  const frameWidth = Math.max(right, bottom * PREVIEW_RATIO);
  const scale = areaWidth / frameWidth;
  return (
    <div
      aria-hidden="true"
      className="aspect-[16/10] w-full p-3"
      style={{
        backgroundImage: "radial-gradient(circle, color-mix(in srgb, var(--foreground) 14%, transparent) 0.6px, transparent 0.8px)",
        backgroundSize: "7px 7px",
      }}
    >
      <div ref={setArea} className="relative size-full">
        {areaWidth > 0 &&
          notes.map((note) => {
            const left = snap(note.x * scale);
            const top = snap(note.y * scale);
            const width = Math.max(2, snap((note.x + note.width) * scale) - left);
            const height = Math.max(2, snap((note.y + note.height) * scale) - top);
            return (
              <div
                key={note.id}
                className="absolute overflow-hidden rounded-[1px] shadow-[0_1px_3px_rgb(0_0_0/0.35)]"
                style={{ left, top, width, height }}
              >
                {note.kind === "image" ? <PreviewImage note={note} /> : <PreviewText note={note} />}
              </div>
            );
          })}
      </div>
    </div>
  );
}

/**
 * The boards of the Notes page: a round glass button beside the search pill opens a glass-strong
 * popover with every board as a tile in a 3-column grid (a live preview, its name and note count;
 * rename and delete on hover), and a "New board" tile at the end.
 */
export function BoardMenu({ boards, currentId, notes, onSelect }: BoardMenuProps) {
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const createBoard = useCreateNoteBoard();
  const renameBoard = useRenameNoteBoard();
  const deleteBoard = useDeleteNoteBoard();
  const { confirm, dialog: confirmDialog } = useConfirm();

  const notesByBoard = useMemo(() => {
    const groups = new Map<number, Note[]>();
    for (const note of notes) {
      const group = groups.get(note.boardId);
      if (group) group.push(note);
      else groups.set(note.boardId, [note]);
    }
    return groups;
  }, [notes]);

  function reset() {
    setEditingId(null);
    setAdding(false);
    setDraft("");
  }

  function startRename(board: NoteBoard) {
    setAdding(false);
    setEditingId(board.id);
    setDraft(board.name);
  }

  function startAdd() {
    setEditingId(null);
    setAdding(true);
    setDraft("");
  }

  function commitRename() {
    const board = boards.find((candidate) => candidate.id === editingId);
    const name = draft.trim();
    if (board && name && name !== board.name) renameBoard.mutate({ id: board.id, name });
    reset();
  }

  function commitAdd() {
    const name = draft.trim() || "Untitled board";
    reset();
    createBoard.mutate(name, {
      onSuccess: (id) => {
        onSelect(id);
        setOpen(false);
      },
      onError: () => showToast({ message: "Could not create the board" }),
    });
  }

  async function remove(board: NoteBoard) {
    setOpen(false);
    const count = notesByBoard.get(board.id)?.length ?? 0;
    const confirmed = await confirm({
      title: "Delete board?",
      description:
        count === 0
          ? `“${board.name}” will be deleted.`
          : `“${board.name}” and its ${count} ${count === 1 ? "note" : "notes"} will be permanently deleted.`,
      confirmLabel: "Delete board",
    });
    if (!confirmed) return;
    deleteBoard.mutate(board.id, {
      onSuccess: () => {
        if (board.id === currentId) {
          const next = boards.find((candidate) => candidate.id !== board.id);
          if (next) onSelect(next.id);
        }
      },
      onError: () => showToast({ message: "Could not delete the board" }),
    });
  }

  function handleKeys(event: KeyboardEvent<HTMLInputElement>, commit: () => void) {
    if (event.key === "Enter") {
      event.preventDefault();
      commit();
    } else if (event.key === "Escape") {
      // Leave the field, not the whole menu.
      event.preventDefault();
      event.stopPropagation();
      reset();
    }
  }

  const current = boards.find((board) => board.id === currentId);

  return (
    <>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) reset();
        }}
      >
        <PopoverTrigger
          aria-label="Boards"
          title={current ? `Boards · ${current.name}` : "Boards"}
          className="pane grid size-11 shrink-0 place-items-center rounded-full text-white outline-none transition-[scale] duration-150 hover:scale-105 focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-95 data-[popup-open]:scale-95"
        >
          <Menu className="size-[18px]" strokeWidth={2.25} />
        </PopoverTrigger>
        <PopoverContent align="end" sideOffset={8} className="w-[584px] max-w-[calc(100vw-32px)] gap-0 p-3">
          <div className="flex items-baseline justify-between px-1 pb-3">
            <p className="text-[13px] font-medium">Boards</p>
            <p className="text-xs text-muted-foreground tabular-nums">{boards.length}</p>
          </div>
          <ul className="grid max-h-[min(460px,60vh)] grid-cols-3 gap-3 overflow-y-auto p-0.5">
            {boards.map((board) => {
              const isCurrent = board.id === currentId;
              const boardNotes = notesByBoard.get(board.id) ?? [];
              return (
                <li key={board.id} className="group relative min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      onSelect(board.id);
                      setOpen(false);
                    }}
                    aria-current={isCurrent ? "true" : undefined}
                    aria-label={`${board.name}, ${boardNotes.length} ${boardNotes.length === 1 ? "note" : "notes"}`}
                    className={`glass-well block w-full overflow-hidden rounded-[14px] outline-none transition-[box-shadow,scale] duration-150 hover:shadow-[inset_0_0_0_1px_var(--glass-edge)] focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-[0.98] ${
                      isCurrent ? "shadow-[inset_0_0_0_2px_var(--sky-accent)] hover:shadow-[inset_0_0_0_2px_var(--sky-accent)]" : ""
                    }`}
                  >
                    <BoardPreview notes={boardNotes} />
                  </button>
                  <div className="absolute top-1.5 right-1.5 flex gap-1 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
                    <button
                      type="button"
                      className={TILE_ACTION}
                      onClick={() => startRename(board)}
                      aria-label={`Rename ${board.name}`}
                      title="Rename"
                    >
                      <Pencil className="size-3.5" />
                    </button>
                    {boards.length > 1 && (
                      <button
                        type="button"
                        className={`${TILE_ACTION} hover:text-red-300`}
                        onClick={() => void remove(board)}
                        aria-label={`Delete ${board.name}`}
                        title="Delete"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    )}
                  </div>
                  <div className="mt-2 flex h-8 items-center gap-1.5 px-1">
                    {editingId === board.id ? (
                      <input
                        autoFocus
                        value={draft}
                        onChange={(event) => setDraft(event.target.value)}
                        onKeyDown={(event) => handleKeys(event, commitRename)}
                        onBlur={commitRename}
                        aria-label="Board name"
                        maxLength={60}
                        className={NAME_INPUT}
                      />
                    ) : (
                      <>
                        {isCurrent && <Check className="size-3.5 shrink-0 text-sky-accent" strokeWidth={2.75} aria-hidden="true" />}
                        <span
                          className={`min-w-0 flex-1 truncate text-sm ${isCurrent ? "font-medium" : "text-foreground/85"}`}
                          onDoubleClick={() => startRename(board)}
                        >
                          {board.name}
                        </span>
                        <span className="text-xs text-muted-foreground tabular-nums">{boardNotes.length}</span>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
            <li className="min-w-0">
              {adding ? (
                <>
                  {/* The board it will become: an empty preview, edged in the glass's own light hairline. */}
                  <div className="glass-well overflow-hidden rounded-[14px] shadow-[inset_0_0_0_1px_var(--glass-edge)]">
                    <div
                      aria-hidden="true"
                      className="grid aspect-[16/10] w-full place-items-center text-foreground/30"
                      style={{
                        backgroundImage:
                          "radial-gradient(circle, color-mix(in srgb, var(--foreground) 14%, transparent) 0.6px, transparent 0.8px)",
                        backgroundSize: "7px 7px",
                      }}
                    >
                      <Plus className="size-5" />
                    </div>
                  </div>
                  {/* The name row, set like the other tiles' names: a bare field on a hairline, no box. */}
                  <form
                    className="mt-2 flex h-8 items-center gap-1 border-b border-foreground/15 pl-1 transition-colors focus-within:border-sky-accent"
                    onSubmit={(event) => {
                      event.preventDefault();
                      commitAdd();
                    }}
                  >
                    <input
                      autoFocus
                      value={draft}
                      onChange={(event) => setDraft(event.target.value)}
                      onKeyDown={(event) => handleKeys(event, commitAdd)}
                      placeholder="Name this board"
                      aria-label="New board name"
                      maxLength={60}
                      className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-foreground/40"
                    />
                    <button
                      type="submit"
                      disabled={createBoard.isPending}
                      aria-label="Create board"
                      title="Create board (Enter)"
                      className={`grid size-6 shrink-0 place-items-center rounded-full outline-none transition-[color,background-color,scale] duration-150 hover:bg-foreground/10 active:scale-90 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-40 ${
                        draft.trim() ? "text-sky-accent" : "text-foreground/45"
                      }`}
                    >
                      <Check className="size-3.5" strokeWidth={2.75} />
                    </button>
                  </form>
                </>
              ) : (
                <button
                  type="button"
                  onClick={startAdd}
                  className="flex aspect-[16/10] w-full flex-col items-center justify-center gap-1.5 rounded-[14px] border border-dashed border-foreground/20 text-sm text-foreground/70 outline-none transition-[color,border-color,background-color,scale] duration-150 hover:border-foreground/35 hover:bg-foreground/[0.04] hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-[0.98]"
                >
                  <Plus className="size-5" />
                  New board
                </button>
              )}
            </li>
          </ul>
        </PopoverContent>
      </Popover>
      {confirmDialog}
    </>
  );
}
