/**
 * md-selection — przezroczysta podmiana kopiowania zaznaczenia w pi.
 *
 * Z punktu widzenia użytkownika NIC się nie zmienia: normalnie zaznacza
 * fragment myszą w terminalu i kopiuje (Ctrl+Shift+C / multi-klik). Pod spodem
 * pi wywołuje `TUI.copyTextToClipboard(text)` — jedyny punkt zbiorczy, przez
 * który przechodzą BOTH `copyActiveSelectionToClipboard` i
 * `copySelectionToClipboard` (sprawdzone w tui-alt-screen.js:139 i 1248).
 * Podmieniamy tę metodę tak, żeby do schowka szedł `cleanMarkdown(text)`:
 * wyczyszczony, poprawny Markdown (bez miękkich łamań, guttra, z naprawionymi
 * wcięciami list i tabel). Flash „Copied!" i ścieżka schowka (native/OSC 52)
 * zostają nietknięte — bo wołamy oryginalną metodę na wyczyszczonym tekście.
 *
 * `getActiveSelectionText()` zwraca już plain text (`stripTerminalSequences`,
 * tui-alt-screen.js:1239), więc `cleanMarkdown` nie widzi kodów ANSI.
 *
 * Uruchomienie do testów:  pi -e ./.pi/extensions/md-selection.ts
 * Brak komend — działa samo, na każdym kopiowaniu zaznaczenia.
 */
import { type ExtensionAPI, type TUI } from "@earendil-works/pi-coding-agent";

/** Znacznik na instancji TUI: nie podpinaj się drugi raz po /reload. */
const PATCHED = Symbol.for("md-selection.patched");

/**
 * Naprawa Markdownu ze zaznaczenia:
 *  - normalizacja końców linii (\r\n -> \n, brak białych ogonów, <=1 pusty),
 *  - usunięcie guttra z numerami linii ("  12 │ ..."),
 *  - scalanie miękkich łamań w jedną logiczną linię (poza blokami),
 *  - normalizacja wcięcia list do kroków 2-spacji wg głębokości,
 *  - odbudowa tabel z TSV / wyrównanych kolumn do składni pipe,
 *  - kod w fence'ach i inline `code` zostaje nietknięty.
 */
export function cleanMarkdown(input: string): string {
  // 1. Końce linii + białe ogony + gutter z numerami ("12 │ treść" / "  12 | treść").
  let lines = input.replace(/\r\n?/g, "\n").split("\n").map((l) => {
    const g = l.match(/^\s*\d{1,4}\s*[│|]\s?(.*)$/); // gutter z pionową kreską
    const src = g ? g[1] : l;
    return src.replace(/[ \t]+$/, "");
  });

  // 2. Skan blok po bloku: fence i tabel traktujemy verbatim, resztę scalamy.
  const out: string[] = [];
  let inFence = false;
  let fenceMarker = "";
  const indentStack: number[] = []; // głębokość listy względem przodków, nie surowych spacji
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fence = line.match(RE_FENCE);
    if (fence) {
      if (!inFence) { inFence = true; fenceMarker = fence[1]; }
      else if (line.trim().startsWith(fenceMarker)) inFence = false;
      out.push(line); i++; continue;
    }
    if (inFence) { out.push(line); i++; continue; }

    if (RE_TABLE_PIPE.test(line)) {
      const block: string[] = [];
      while (i < lines.length && RE_TABLE_PIPE.test(lines[i])) block.push(lines[i++]);
      out.push(...normalizePipeTable(block));
      continue;
    }
    if (looksLikeTsv(line) && i + 1 < lines.length && looksLikeTsv(lines[i + 1])) {
      const block: string[] = [];
      while (i < lines.length && looksLikeTsv(lines[i])) block.push(lines[i++]);
      out.push(...tsvToTable(block));
      continue;
    }
    if (RE_LIST.test(line)) {
      const m = line.match(RE_LIST)!;
      const raw = m[1].length;
      while (indentStack.length && indentStack[indentStack.length - 1] > raw) indentStack.pop();
      if (!indentStack.length || indentStack[indentStack.length - 1] < raw) indentStack.push(raw);
      out.push(" ".repeat((indentStack.length - 1) * 2) + line.slice(m[1].length));
      i++; continue;
    }

    // 3. Miękkie łamanie: sklej z poprzednią linią tekstową.
    if (out.length && isSoftWrap(out[out.length - 1], line)) {
      out[out.length - 1] = out[out.length - 1].trimEnd() + " " + line.trimStart();
    } else {
      out.push(line);
    }
    i++;
  }

  // 4. Zwiń wielokrotne puste linie do jednej i zapewnij pojedynczy końcowy \n.
  const collapsed: string[] = [];
  for (const l of out) {
    if (!l.trim() && collapsed.length && !collapsed[collapsed.length - 1].trim()) continue;
    collapsed.push(l);
  }
  while (collapsed.length && !collapsed[collapsed.length - 1].trim()) collapsed.pop();
  return collapsed.join("\n") + "\n";
}

// --- heurystyki blokowe --------------------------------------------------------

const RE_HEADING = /^#{1,6}\s/;
const RE_LIST = /^(\s*)([-*+]|\d{1,3}[.)])\s+/;
const RE_BLOCKQUOTE = /^\s*>/;
const RE_FENCE = /^\s*(```|~~~)/;
const RE_TABLE_PIPE = /^\s*\|.*\|\s*$/;
const RE_HR = /^\s*([-*_])(\s*\1){2,}\s*$/;

function isBlockStart(line: string): boolean {
  return RE_HEADING.test(line) || RE_LIST.test(line) || RE_BLOCKQUOTE.test(line)
    || RE_FENCE.test(line) || RE_TABLE_PIPE.test(line) || RE_HR.test(line);
}

/** Twarde łamanie w środku zdania: poprzedni nie kończy się interpunkcją,
 *  następny zaczyna się małą literą i nie jest blokiem -> sklej w logiczną linię. */
function isSoftWrap(prev: string, next: string): boolean {
  if (!prev.trim() || !next.trim()) return false;
  if (isBlockStart(prev) || isBlockStart(next)) return false;
  if (/[.!?:;)\]”"]$/.test(prev.trimEnd())) return false; // koniec zdania/cytatu
  if (/^[-*+\d>|#]/.test(next.trimStart())) return false; // wygląda na listę/cytat/nagłówek
  return /^[a-ząćęłńóśźż]/.test(next.trimStart()); // kontynuacja zdania
}

/** Wiersz z >=1 tabulatorem i bez potoku pipe -> prawdopodobnie TSV. */
function looksLikeTsv(line: string): boolean {
  return !RE_TABLE_PIPE.test(line) && line.includes("\t") && line.trim() !== "";
}

/** TSV (nagłówek + wiersze) -> GitHub pipe tabela z wyrównanymi kolumnami. */
function tsvToTable(rows: string[]): string[] {
  const cells = rows.map((r) => r.split("\t").map((c) => c.trim()));
  const cols = Math.max(...cells.map((c) => c.length));
  const grid = cells.map((c) => { const x = c.slice(); while (x.length < cols) x.push(""); return x; });
  const widths: number[] = [];
  for (let c = 0; c < cols; c++) widths[c] = Math.max(3, ...grid.map((r) => (r[c] || "").length));
  const fmt = (r: string[]) => "| " + r.map((c, k) => (c || "").padEnd(widths[k])).join(" | ").trimEnd() + " |";
  const sep = "|" + widths.map((w) => "-".repeat(w)).join("|") + "|";
  return [fmt(grid[0]), sep, ...grid.slice(1).map(fmt)];
}

/** Istniejąca tabela pipe: wyrównaj szerokości kolumn i popraw separator. */
function normalizePipeTable(block: string[]): string[] {
  const rows = block.map((r) => r.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim()));
  const cols = Math.max(...rows.map((r) => r.length));
  const grid = rows.map((r) => { const x = r.slice(); while (x.length < cols) x.push(""); return x; });
  const isSep = (r: string[]) => r.length > 0 && r.every((c) => /^:?-+:?$/.test(c.replace(/\s/g, "")));
  const widths: number[] = [];
  for (let c = 0; c < cols; c++) widths[c] = Math.max(3, ...grid.filter((r) => !isSep(r)).map((r) => (r[c] || "").length));
  const fmt = (r: string[]) => "| " + r.map((c, k) => (c || "").padEnd(widths[k])).join(" | ").trimEnd() + " |";
  const out: string[] = [];
  for (const r of grid) {
    if (isSep(r)) out.push("|" + widths.map((w) => "-".repeat(w)).join("|") + "|");
    else out.push(fmt(r));
  }
  if (!grid.some(isSep) && out.length >= 1) out.splice(1, 0, "|" + widths.map((w) => "-".repeat(w)).join("|") + "|");
  return out;
}

/** Podmień TUI.copyTextToClipboard raz, żeby do schowka szedł czysty Markdown. */
function installPatch(tui: TUI): void {
  // SAFETY: copyTextToClipboard jest publiczną metodą TUI w uruchomieniu, ale
  // brak jej w typach .d.ts (pi-tui eksponuje tylko copyActiveSelectionToClipboard);
  // rzut ujawnia ją + pozwala powiesić symbol idempotencji na instancji.
  const t = tui as unknown as Record<symbol, boolean | undefined> & {
    copyTextToClipboard?(text: string): Promise<boolean>;
  };
  if (t[PATCHED]) return; // idempotentne: /reload nie zawija metody po raz drugi
  // Pi 1.8.0 podaje fabryce widgetu Proxy żywego renderera (tui-renderer.js
  // createInteractiveTuiReference). TuiMainScreen nie ma copyTextToClipboard —
  // metoda jest tylko na TuiAltScreen (pi-tui tui-alt-screen.js:1250) — więc
  // bez guarda undefined.bind() wywraca session_start. W trybie głównym
  // pi nie przechwytuje kopiowania zaznaczenia, więc czekananie jest poprawne;
  // przełączenie na tryb alternatywny ponownie emituje session_start i podpinamy się wtedy.
  if (typeof t.copyTextToClipboard !== "function") return;
  const orig = t.copyTextToClipboard.bind(t);
  t.copyTextToClipboard = async (text: string): Promise<boolean> => orig(cleanMarkdown(text));
  t[PATCHED] = true;
}

export default function (pi: ExtensionAPI) {
  // Niewidoczny widgec: jego fabryka dostarcza żywy uchwyt TUI, na którym
  // podpinamy się raz. Brak komendy — kopiowanie działa samo, przezroczysto.
  pi.on("session_start", (_e, ctx) => {
    ctx.ui.setWidget("md-selection", (tui: TUI) => {
      installPatch(tui);
      return { render: () => [], invalidate() {}, handleInput: () => {} } as never;
    });
  });
}
