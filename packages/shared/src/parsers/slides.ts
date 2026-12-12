export interface SlideFrontmatter {
  title?: string;
  theme?: "light" | "dark";
  aspectRatio: "16:9" | "4:3";
  paginate: boolean;
}

export interface SlideItem {
  index: number;
  markdown: string;
  notes: string;
}

export interface ParsedSlidesDeck {
  frontmatter: SlideFrontmatter;
  slides: SlideItem[];
}

interface FenceState {
  char: "`" | "~";
  length: number;
}

const OPEN_FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const SLIDE_SEPARATOR_RE = /^ {0,3}-{3,}[ \t]*$/;
const YAML_PAIR_RE = /^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$/;
const NOTE_BLOCK_HEADING_RE = /^[ \t]*note:[ \t]*$/i;

function matchOpenFence(line: string): FenceState | null {
  const match = OPEN_FENCE_RE.exec(line);
  if (!match) {
    return null;
  }
  const marker = match[1];
  const info = match[2] ?? "";
  if (!marker) {
    return null;
  }
  const char = marker[0] as "`" | "~";
  // CommonMark: backtick code fence info strings cannot contain backticks.
  if (char === "`" && info.includes("`")) {
    return null;
  }
  return { char, length: marker.length };
}

function isClosingFence(line: string, fence: FenceState): boolean {
  const trimmed = line.replace(/^ {0,3}/, "");
  if (!trimmed.startsWith(fence.char.repeat(fence.length))) {
    return false;
  }
  let i = 0;
  while (i < trimmed.length && trimmed[i] === fence.char) {
    i++;
  }
  return trimmed.slice(i).trim().length === 0;
}

function unquoteYamlValue(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if (first === '"' && last === '"') {
      return trimmed.slice(1, -1).replace(/\\(["\\])/g, "$1");
    }
    if (first === "'" && last === "'") {
      return trimmed.slice(1, -1).replace(/''/g, "'");
    }
  }
  return trimmed;
}

function parseLeadingFrontmatter(lines: readonly string[]): {
  frontmatter: SlideFrontmatter;
  bodyStartLine: number;
} {
  const defaults: SlideFrontmatter = {
    aspectRatio: "16:9",
    paginate: true,
  };

  if (lines.length < 2) {
    return { frontmatter: defaults, bodyStartLine: 0 };
  }

  const firstLine = lines[0];
  if (firstLine === undefined || !/^---[ \t]*$/.test(firstLine)) {
    return { frontmatter: defaults, bodyStartLine: 0 };
  }

  let closingIndex = -1;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (line !== undefined && /^(?:---|\.\.\.)[ \t]*$/.test(line)) {
      closingIndex = i;
      break;
    }
  }

  if (closingIndex === -1) {
    return { frontmatter: defaults, bodyStartLine: 0 };
  }

  const candidateLines = lines.slice(1, closingIndex);
  const parsedEntries: Array<[string, string]> = [];

  for (const rawLine of candidateLines) {
    const trimmed = rawLine.trim();
    if (trimmed === "" || trimmed.startsWith("#")) {
      continue;
    }
    const pairMatch = YAML_PAIR_RE.exec(trimmed);
    if (!pairMatch) {
      // Not valid YAML key-value frontmatter; treat the whole document as slides.
      return { frontmatter: defaults, bodyStartLine: 0 };
    }
    const key = pairMatch[1];
    const value = pairMatch[2];
    if (key !== undefined && value !== undefined) {
      parsedEntries.push([key, unquoteYamlValue(value)]);
    }
  }

  const frontmatter: SlideFrontmatter = { ...defaults };
  for (const [key, value] of parsedEntries) {
    const normalizedKey = key.toLowerCase().replace(/[-_]/g, "");
    if (normalizedKey === "title") {
      if (value.length > 0) {
        frontmatter.title = value;
      }
    } else if (normalizedKey === "theme") {
      const lowered = value.toLowerCase();
      if (lowered === "light" || lowered === "dark") {
        frontmatter.theme = lowered;
      }
    } else if (normalizedKey === "aspectratio") {
      if (value === "16:9" || value === "4:3") {
        frontmatter.aspectRatio = value;
      }
    } else if (normalizedKey === "paginate") {
      const lowered = value.toLowerCase();
      if (lowered === "true") {
        frontmatter.paginate = true;
      } else if (lowered === "false") {
        frontmatter.paginate = false;
      }
    }
  }

  return { frontmatter, bodyStartLine: closingIndex + 1 };
}

function splitSlideChunks(lines: readonly string[]): string[][] {
  const chunks: string[][] = [];
  let current: string[] = [];
  let fence: FenceState | null = null;

  for (const line of lines) {
    if (fence !== null) {
      current.push(line);
      if (isClosingFence(line, fence)) {
        fence = null;
      }
      continue;
    }

    const opened = matchOpenFence(line);
    if (opened !== null) {
      fence = opened;
      current.push(line);
      continue;
    }

    if (SLIDE_SEPARATOR_RE.test(line)) {
      chunks.push(current);
      current = [];
      continue;
    }

    current.push(line);
  }

  chunks.push(current);
  return chunks;
}

function extractSlideNotes(slideLines: readonly string[]): {
  markdown: string;
  notes: string;
} {
  const notesParts: string[] = [];
  const keptLines: string[] = [];
  let fence: FenceState | null = null;
  let inCommentNote = false;
  let commentNoteBuffer: string[] = [];

  for (let i = 0; i < slideLines.length; i++) {
    const line = slideLines[i] ?? "";

    if (inCommentNote) {
      const closeIdx = line.indexOf("-->");
      if (closeIdx !== -1) {
        commentNoteBuffer.push(line.slice(0, closeIdx));
        const collected = commentNoteBuffer.join("\n").trim();
        if (collected.length > 0) {
          notesParts.push(collected);
        }
        commentNoteBuffer = [];
        inCommentNote = false;
        const remainder = line.slice(closeIdx + 3);
        if (remainder.trim().length > 0) {
          keptLines.push(remainder);
        }
      } else {
        commentNoteBuffer.push(line);
      }
      continue;
    }

    if (fence !== null) {
      keptLines.push(line);
      if (isClosingFence(line, fence)) {
        fence = null;
      }
      continue;
    }

    const opened = matchOpenFence(line);
    if (opened !== null) {
      fence = opened;
      keptLines.push(line);
      continue;
    }

    // Check for trailing `Note:` block (on its own line, followed by remaining lines).
    if (NOTE_BLOCK_HEADING_RE.test(line)) {
      const trailingNote = slideLines
        .slice(i + 1)
        .join("\n")
        .trim();
      if (trailingNote.length > 0) {
        notesParts.push(trailingNote);
      }
      break;
    }

    // Check for single-line or multi-line `<!-- Note: ... -->` comments.
    const commentNoteStart = /<!--\s*note\s*:/i.exec(line);
    if (commentNoteStart !== null) {
      const before = line.slice(0, commentNoteStart.index);
      const afterMarker = line.slice(commentNoteStart.index + commentNoteStart[0].length);
      const closeIdx = afterMarker.indexOf("-->");
      if (closeIdx !== -1) {
        const inlineNote = afterMarker.slice(0, closeIdx).trim();
        if (inlineNote.length > 0) {
          notesParts.push(inlineNote);
        }
        const after = afterMarker.slice(closeIdx + 3);
        const combined = `${before}${after}`;
        if (combined.trim().length > 0) {
          keptLines.push(combined);
        }
      } else {
        if (before.trim().length > 0) {
          keptLines.push(before);
        }
        inCommentNote = true;
        commentNoteBuffer = [afterMarker];
      }
      continue;
    }

    keptLines.push(line);
  }

  if (inCommentNote && commentNoteBuffer.length > 0) {
    const collected = commentNoteBuffer.join("\n").trim();
    if (collected.length > 0) {
      notesParts.push(collected);
    }
  }

  return {
    markdown: keptLines.join("\n").trim(),
    notes: notesParts.join("\n\n").trim(),
  };
}

export function parseSlidesDeck(markdown: string): ParsedSlidesDeck {
  const normalized = markdown.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");

  const { frontmatter, bodyStartLine } = parseLeadingFrontmatter(lines);
  const bodyLines = lines.slice(bodyStartLine);
  const chunks = splitSlideChunks(bodyLines);

  const slides: SlideItem[] = [];
  for (const chunk of chunks) {
    const { markdown: slideMarkdown, notes } = extractSlideNotes(chunk);
    if (slideMarkdown.length === 0 && notes.length === 0) {
      continue;
    }
    slides.push({
      index: slides.length,
      markdown: slideMarkdown,
      notes,
    });
  }

  return { frontmatter, slides };
}
