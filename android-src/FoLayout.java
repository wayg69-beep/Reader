package com.alreader.webreader;

import java.util.ArrayList;
import java.util.List;

/**
 * Вёрстка одной главы в колонки. Чистая Java без Android: все размеры в пикселях устройства.
 * Строки набираются по измеренной ширине слов, поэтому текст никогда не выходит за колонку
 * и ничего не обрезается. Смещения в тексте те же, что в веб-читалке (без мягких переносов).
 */
final class FoLayout {
    static final int LEFT = 0, CENTER = 1, RIGHT = 2, JUSTIFY = 3;

    static final class Style implements Cloneable {
        String font = "serif";
        float size = 20, indent, left, right, mt, mb, lh = 29, ls, ws, va, shR, shX, shY, stW;
        int weight = 400, color = 0xFF000000, align = JUSTIFY, shC, stC;
        boolean italic, under, strike, hyph = true, brk, keep;

        Style copy() {
            try {
                return (Style) clone();
            } catch (CloneNotSupportedException e) {
                throw new AssertionError(e);
            }
        }
    }

    static final class Run {
        int from, to, style, link = -1;
    }

    static final class Block {
        int b = -1, style;
        String text = "";
        Run[] runs = new Run[0];
        int[] br = new int[0];
        String img;
        int[] atomOff = new int[0];   // картинки внутри строки: смещение в тексте
        String[] atomImg = new String[0];
        float space;                  // высота пустой строки
        int dropLen, dropStyle;       // буквица: сколько первых символов и каким оформлением
        boolean tail;                 // начало следующей главы в пустой правой колонке
        String marker;                // маркер или номер пункта списка
        boolean hr;                   // горизонтальная черта
        int color = 0xFF808080;       // цвет черты и рамок ячеек
        int[] tb;                     // ячейка таблицы: {таблица, строка, столбец, объединено столбцов, всего столбцов}
        float padX, padY, tableGap;
    }

    /** Рамка ячейки (stroke) или черта; координаты внутри колонки. */
    static final class Box {
        int col, color;
        float x, y, w, h;
        boolean stroke;
    }

    interface Measure {
        float width(Style s, String t);

        float ascent(Style s);

        float descent(Style s);

        /** {ширина, высота} в пикселях устройства или null, если картинки нет. */
        float[] image(String key);
    }

    static final class Frag {
        int from, to, link = -1;
        String text = "", img;
        Style st;
        float x, w, h;
    }

    static final class Line {
        int b = -1, from, to, col;
        float x, y, h, base, asc, desc;
        final List<Frag> frags = new ArrayList<>();
        String img;
        float iw, ih;
        Style st;
        float cellX, cellW;     // границы ячейки таблицы внутри колонки (вне таблиц cellW = 0)
        String marker;
        float markerX;          // где начинается текст пункта: маркер стоит левее
    }

    static final class Result {
        final List<Box> boxes = new ArrayList<>();
        final List<Line> lines = new ArrayList<>();
        int columns = 1;
        boolean tail; // в пустой колонке уместилось начало следующей главы
    }

    /** Слово: куски разного оформления, склеенные без пробела. */
    private static final class Word {
        final List<Frag> parts = new ArrayList<>();
        float space;   // ширина пробела перед словом
        float width;
        boolean forced; // перед словом принудительный перенос строки
    }

    // ------------------------------------------------------------------ переносы (как в www/js/hyphen.js)
    private static final String RU_V = "аеёиоуыэюяАЕЁИОУЫЭЮЯ", RU_SIGN = "ъьйЪЬЙ", EN_V = "aeiouyAEIOUY";
    private static final String[] EN_SUF = {"ically", "ical", "ally", "ence", "ance", "tion", "sion", "ment", "ness", "able", "ible", "less", "ious", "ing", "ful"};

    static List<Integer> breaks(String w) {
        List<Integer> out = new ArrayList<>();
        int a0 = 0;
        while (a0 < w.length()) {
            if (!Character.isLetter(w.charAt(a0))) {
                a0++;
                continue;
            }
            int e = a0;
            while (e < w.length() && Character.isLetter(w.charAt(e))) e++;
            String s = w.substring(a0, e);
            char c0 = s.charAt(0);
            boolean ru = (c0 >= 'а' && c0 <= 'я') || (c0 >= 'А' && c0 <= 'Я') || c0 == 'ё' || c0 == 'Ё';
            if (s.length() >= (ru ? 5 : 7)) {
                for (int p : ru ? breaksRu(s) : breaksEn(s)) out.add(a0 + p);
            }
            a0 = e;
        }
        for (int i = 1; i < w.length() - 1; i++) {
            char c = w.charAt(i);
            if (c == '-' || c == '\u2014' || c == '\u2013') out.add(i + 1);
        }
        java.util.Collections.sort(out);
        return out;
    }

    private static List<Integer> breaksRu(String w) {
        int n = w.length();
        List<Integer> vow = new ArrayList<>();
        for (int i = 0; i < n; i++) if (RU_V.indexOf(w.charAt(i)) >= 0) vow.add(i);
        List<Integer> out = new ArrayList<>();
        for (int k = 0; k + 1 < vow.size(); k++) {
            int a = vow.get(k), b = vow.get(k + 1), c = b - a - 1, pos;
            if (c == 0) pos = b;
            else if (c == 1) pos = RU_SIGN.indexOf(w.charAt(a + 1)) >= 0 ? a + 2 : a + 1;
            else {
                pos = a + 2;
                if (RU_SIGN.indexOf(w.charAt(pos)) >= 0) pos++;
            }
            if (pos > a && pos < b + 1 && (pos >= n || RU_SIGN.indexOf(w.charAt(pos)) < 0) && pos >= 2 && n - pos >= 3) out.add(pos);
        }
        return out;
    }

    private static List<Integer> breaksEn(String w) {
        int n = w.length();
        List<Integer> out = new ArrayList<>();
        for (int i = 3; i <= n - 3; i++) {
            if (w.charAt(i - 1) == w.charAt(i) && EN_V.indexOf(w.charAt(i)) < 0 && EN_V.indexOf(w.charAt(i - 2)) >= 0) out.add(i);
        }
        String low = w.toLowerCase(java.util.Locale.ROOT);
        for (String s : EN_SUF) {
            if (low.endsWith(s)) {
                if (s.length() >= 3 && n - s.length() >= 3) out.add(n - s.length());
                break;
            }
        }
        return out;
    }

    // ------------------------------------------------------------------ слова
    private static boolean isSpace(char c) {
        return c == ' ' || c == '\n' || c == '\t' || c == '\r' || c == '\f';
    }

    private static int runAt(Run[] runs, int i) {
        for (int k = 0; k < runs.length; k++) if (i >= runs[k].from && i < runs[k].to) return k;
        return -1;
    }

    private static List<Word> words(Block bl, Style[] styles, Measure m) {
        List<Word> out = new ArrayList<>();
        Style base = styles[bl.style];
        String t = bl.text;
        int n = t.length(), i = Math.min(bl.dropLen, t.length()), br = 0, at = 0;
        boolean spaceBefore = false, forced = false;
        Style spaceStyle = base;
        Word w = null;
        while (i <= n) {
            boolean brHere = br < bl.br.length && bl.br[br] <= i;
            if (brHere) {
                br++;
                w = null;
                forced = true;
                spaceBefore = false;
                continue;
            }
            if (at < bl.atomOff.length && bl.atomOff[at] <= i) {
                float[] sz = m.image(bl.atomImg[at]);
                if (sz != null && sz[1] > 0) {
                    Frag f = new Frag();
                    f.from = f.to = i;
                    f.img = bl.atomImg[at];
                    f.st = base;
                    f.h = base.size;
                    f.w = sz[0] * base.size / sz[1];
                    if (w == null) {
                        w = new Word();
                        w.space = spaceBefore && !out.isEmpty() ? m.width(spaceStyle, " ") + spaceStyle.ws : 0;
                        w.forced = forced;
                        forced = false;
                        spaceBefore = false;
                        out.add(w);
                    }
                    w.parts.add(f);
                    w.width += f.w;
                }
                at++;
                continue;
            }
            if (i == n) break;
            if (isSpace(t.charAt(i))) {
                int r = runAt(bl.runs, i);
                spaceStyle = r < 0 ? base : styles[bl.runs[r].style];
                spaceBefore = true;
                w = null;
                i++;
                continue;
            }
            int r = runAt(bl.runs, i);
            int e = i + 1;
            while (e < n && !isSpace(t.charAt(e)) && runAt(bl.runs, e) == r
                    && !(br < bl.br.length && bl.br[br] <= e) && !(at < bl.atomOff.length && bl.atomOff[at] <= e)) e++;
            Frag f = new Frag();
            f.from = i;
            f.to = e;
            f.text = t.substring(i, e);
            f.st = r < 0 ? base : styles[bl.runs[r].style];
            f.link = r < 0 ? -1 : bl.runs[r].link;
            f.w = m.width(f.st, f.text);
            if (w == null) {
                w = new Word();
                w.space = spaceBefore && !out.isEmpty() ? m.width(spaceStyle, " ") + spaceStyle.ws : 0;
                w.forced = forced;
                forced = false;
                spaceBefore = false;
                out.add(w);
            }
            w.parts.add(f);
            w.width += f.w;
            i = e;
        }
        return out;
    }

    /** Делит слово после cut символов; hyphen — дописать дефис к первой части. Возвращает {начало, конец}. */
    private static Word[] split(Word w, int cut, boolean hyphen, Measure m) {
        Word a = new Word(), b = new Word();
        a.space = w.space;
        a.forced = w.forced;
        int seen = 0;
        for (Frag f : w.parts) {
            int len = f.text.length();
            if (seen + len <= cut) {
                a.parts.add(f);
            } else if (seen >= cut) {
                b.parts.add(f);
            } else {
                int k = cut - seen;
                a.parts.add(piece(f, 0, k, m));
                b.parts.add(piece(f, k, len, m));
            }
            seen += len;
        }
        if (hyphen && !a.parts.isEmpty()) {
            Frag last = a.parts.get(a.parts.size() - 1);
            if (!last.text.isEmpty()) {
                char c = last.text.charAt(last.text.length() - 1);
                if (c != '-' && c != '\u2014' && c != '\u2013') {
                    Frag h = piece(last, 0, last.text.length(), m);
                    h.text = last.text + "-";
                    h.w = m.width(h.st, h.text);
                    a.parts.set(a.parts.size() - 1, h);
                }
            }
        }
        for (Frag f : a.parts) a.width += f.w;
        for (Frag f : b.parts) b.width += f.w;
        return new Word[]{a, b};
    }

    private static Frag piece(Frag f, int from, int to, Measure m) {
        Frag p = new Frag();
        p.from = f.from + from;
        p.to = f.from + to;
        p.text = f.text.substring(from, to);
        p.st = f.st;
        p.link = f.link;
        p.w = m.width(p.st, p.text);
        return p;
    }

    private static int length(Word w) {
        int n = 0;
        for (Frag f : w.parts) n += f.text.length();
        return n;
    }

    // ------------------------------------------------------------------ строки абзаца
    static List<Line> lines(Block bl, Style[] styles, Measure m, float colW) {
        Style st = styles[bl.style];
        List<Word> ws = words(bl, styles, m);
        List<Line> out = new ArrayList<>();
        int i = 0;
        boolean first = true;
        // буквица, как ::first-letter в вебе: float слева, высота строки .82, поля .07em сверху и .08em справа
        Frag cap = null;
        float capW = 0, capH = 0, capBase = 0, y = 0;
        if (bl.dropLen > 0 && bl.dropLen <= bl.text.length()) {
            Style c = styles[bl.dropStyle];
            cap = new Frag();
            cap.to = bl.dropLen;
            cap.text = bl.text.substring(0, bl.dropLen);
            cap.st = c.copy();
            cap.x = st.left;
            cap.w = m.width(c, cap.text);
            capW = cap.w + c.size * .08f;
            capH = c.size * .89f;
            float a = m.ascent(c), d = m.descent(c);
            capBase = c.size * .07f + (c.size * .82f - a - d) / 2 + a;
        }
        while (i < ws.size() || (cap != null && out.isEmpty())) {
            float inset = y < capH - 1 ? capW : 0;
            float indent = first && st.align != CENTER && st.align != RIGHT ? st.indent : 0;
            float avail = Math.max(1, colW - st.left - st.right - indent - inset);
            List<Word> line = new ArrayList<>();
            float used = 0;
            boolean end = true; // последняя строка абзаца или принудительный перенос
            while (i < ws.size()) {
                Word w = ws.get(i);
                if (w.forced && !line.isEmpty()) break;
                float sp = line.isEmpty() ? 0 : w.space;
                if (used + sp + w.width <= avail + 0.5f) {
                    line.add(w);
                    used += sp + w.width;
                    i++;
                    continue;
                }
                end = false;
                int len = length(w);
                Word[] cut = null;
                if (st.hyph) {
                    StringBuilder sb = new StringBuilder();
                    for (Frag f : w.parts) sb.append(f.text);
                    List<Integer> pts = breaks(sb.toString());
                    for (int k = pts.size() - 1; k >= 0; k--) {
                        Word[] c = split(w, pts.get(k), true, m);
                        if (used + sp + c[0].width <= avail) {
                            cut = c;
                            break;
                        }
                    }
                }
                if (cut == null && line.isEmpty() && len > 1) {
                    // слово длиннее колонки (адрес, длинная цепочка): режем по буквам, но не обрезаем
                    int lo = 1, hi = len - 1;
                    while (lo < hi) {
                        int mid = (lo + hi + 1) / 2;
                        if (split(w, mid, false, m)[0].width <= avail) lo = mid;
                        else hi = mid - 1;
                    }
                    cut = split(w, lo, false, m);
                }
                if (cut != null) {
                    line.add(cut[0]);
                    used += sp + cut[0].width;
                    ws.set(i, cut[1]);
                } else if (line.isEmpty()) {
                    line.add(w);
                    used += w.width;
                    i++;
                }
                break;
            }
            if (i >= ws.size()) end = true;
            else if (ws.get(i).forced) end = true;
            Line built = build(bl, st, line, used, avail, indent + inset, end, m);
            if (cap != null && out.isEmpty()) {
                cap.st.va = built.base - capBase;
                built.frags.add(0, cap);
                built.from = 0;
                built.to = Math.max(built.to, cap.to);
            }
            y += built.h;
            out.add(built);
            first = false;
        }
        return out;
    }

    private static Line build(Block bl, Style st, List<Word> line, float used, float avail, float indent, boolean end, Measure m) {
        Line l = new Line();
        l.b = bl.b;
        l.st = st;
        int gaps = 0;
        for (int k = 1; k < line.size(); k++) if (line.get(k).space > 0) gaps++;
        float extra = 0, x = st.left + indent;
        if (st.align == JUSTIFY && !end && gaps > 0) extra = Math.max(0, avail - used) / gaps;
        else if (st.align == CENTER) x += Math.max(0, avail - used) / 2;
        else if (st.align == RIGHT) x += Math.max(0, avail - used);
        l.x = x;
        float asc = m.ascent(st), desc = m.descent(st), h = st.lh;
        for (int k = 0; k < line.size(); k++) {
            Word w = line.get(k);
            if (k > 0 && w.space > 0) x += w.space + extra;
            for (Frag f : w.parts) {
                f.x = x;
                x += f.w;
                l.frags.add(f);
                if (f.st != st && f.st.va == 0) {
                    asc = Math.max(asc, m.ascent(f.st));
                    desc = Math.max(desc, m.descent(f.st));
                    h = Math.max(h, st.lh * f.st.size / st.size);
                }
            }
        }
        l.asc = asc;
        l.desc = desc;
        l.h = h;
        l.base = (h - asc - desc) / 2 + asc;
        if (!l.frags.isEmpty()) {
            l.from = l.frags.get(0).from;
            l.to = l.frags.get(l.frags.size() - 1).to;
        }
        return l;
    }

    // ------------------------------------------------------------------ колонки
    static Result layout(List<Block> blocks, Style[] styles, Measure m, float colW, float colH, int perPage, boolean hang) {
        return layout(blocks, styles, m, colW, colH, perPage, hang, 0);
    }

    /** lead = 1 — первая колонка пуста: начало главы уже показано «хвостом» в предыдущей. */
    static Result layout(List<Block> blocks, Style[] styles, Measure m, float colW, float colH, int perPage, boolean hang, int lead) {
        Result r = new Result();
        int col = lead;
        float y = 0, prevMb = 0;
        int tailCol = -1, own = 0; // колонка «хвоста» и число колонок самой главы
        chapter:
        for (int bi = 0; bi < blocks.size(); bi++) {
            Block bl = blocks.get(bi);
            Style st = styles[bl.style];
            if (bl.tail && tailCol < 0) {
                if (perPage != 2 || r.lines.isEmpty() || col % 2 != 0) break; // пустой колонки нет
                own = col + 1;
                tailCol = ++col;
                y = 0;
                prevMb = 0;
            }
            if (bl.space > 0 && bl.tb == null) {
                if (y > 0) y += bl.space;
                continue;
            }
            if (bl.hr) {
                float gap = y > 0 ? Math.max(prevMb, st.mt) : 0;
                if (y > 0 && y + gap + 2 > colH) {
                    col++;
                    y = 0;
                    gap = 0;
                }
                if (tailCol >= 0 && col > tailCol) break;
                y += gap;
                Box x = new Box();
                x.col = col;
                x.color = bl.color;
                x.x = st.left;
                x.y = y;
                x.w = Math.max(1, colW - st.left - st.right);
                x.h = 1;
                r.boxes.add(x);
                y += 2;
                prevMb = st.mb;
                continue;
            }
            if (bl.tb != null) {
                int end = bi + 1;
                while (end < blocks.size() && blocks.get(end).tb != null && blocks.get(end).tb[0] == bl.tb[0] && blocks.get(end).tail == bl.tail) end++;
                Table t = table(blocks.subList(bi, end), styles, m, colW, colH);
                if (t != null) {
                    if (y > 0) y += Math.max(prevMb, bl.tableGap);
                    for (int k = 0; k < t.heights.length; k++) {
                        if (y > 0 && y + t.heights[k] > colH) {
                            col++;
                            y = 0;
                        }
                        if (tailCol >= 0 && col > tailCol) break chapter;
                        for (Line l : t.lines.get(k)) {
                            l.col = col;
                            l.y += y;
                            r.lines.add(l);
                        }
                        for (Box x : t.boxes.get(k)) {
                            x.col = col;
                            x.y = y;
                            r.boxes.add(x);
                        }
                        y += t.heights[k];
                    }
                    prevMb = bl.tableGap;
                    bi = end - 1;
                    continue;
                }
                // строка выше колонки — такую таблицу показываем ячейками друг под другом
                if (bl.space > 0 || bl.text.isEmpty() && bl.img == null) continue;
            }
            if (st.brk && (y > 0 || col % perPage != 0) && !(col == lead && y == 0)) {
                if (bl.tail) break;
                col = (col / perPage + 1) * perPage;
                y = 0;
            }
            List<Line> ls = blockLines(bl, styles, m, colW, colH);
            if (ls.isEmpty()) continue;
            if (bl.marker != null) {
                ls.get(0).marker = bl.marker;
                ls.get(0).markerX = st.left;
            }
            float gap = y > 0 ? Math.max(prevMb, st.mt) : 0;
            float total = 0;
            for (Line l : ls) total += l.h;
            // заголовок не остаётся один внизу колонки
            if (st.keep && y > 0 && y + gap + total + st.lh * 3 > colH && total + st.lh * 3 <= colH) {
                col++;
                y = 0;
                gap = 0;
            }
            y += gap;
            // строки рядом с буквицей не разрываются между колонками
            float capH = bl.dropLen > 0 ? styles[bl.dropStyle].size * .89f : 0;
            if (capH > 0 && y > 0 && y + capH > colH) {
                col++;
                y = 0;
            }
            float top = y;
            int n = ls.size();
            for (int i = 0; i < n; i++) {
                Line l = ls.get(i);
                boolean over = y + l.h > colH + 0.5f;
                if (!hang && !over && y > 0 && n > 1) {
                    boolean lonelyFirst = i == 0 && y + l.h + ls.get(1).h > colH;
                    boolean lonelyLast = i == n - 2 && i > 1 && y + l.h + ls.get(n - 1).h > colH;
                    over = lonelyFirst || lonelyLast;
                }
                if (over && y > 0) {
                    col++;
                    y = 0;
                }
                if (tailCol >= 0 && col > tailCol) break chapter;
                l.col = col;
                l.y = y;
                y += l.h;
                r.lines.add(l);
            }
            if (capH > 0 && ls.get(0).col == col) y = Math.max(y, top + capH); // короткий абзац: следующий идёт ниже буквицы
            prevMb = st.mb;
        }
        r.tail = tailCol >= 0 && !r.lines.isEmpty() && r.lines.get(r.lines.size() - 1).col == tailCol;
        r.columns = tailCol >= 0 ? own : r.lines.isEmpty() ? lead + 1 : r.lines.get(r.lines.size() - 1).col + 1;
        return r;
    }

    private static List<Line> blockLines(Block bl, Style[] styles, Measure m, float colW, float colH) {
        if (bl.img == null) return lines(bl, styles, m, colW);
        List<Line> ls = new ArrayList<>();
        float[] sz = m.image(bl.img);
        if (sz == null || sz[0] <= 0 || sz[1] <= 0) return ls;
        float k = Math.min(1f, Math.min(colW / sz[0], (colH - 6) / sz[1]));
        Line l = new Line();
        l.b = bl.b;
        l.st = styles[bl.style];
        l.img = bl.img;
        l.iw = sz[0] * k;
        l.ih = sz[1] * k;
        l.h = l.ih;
        l.x = (colW - l.iw) / 2;
        ls.add(l);
        return ls;
    }

    // ------------------------------------------------------------------ таблицы
    private static final class Table {
        float[] heights;
        final List<List<Line>> lines = new ArrayList<>();  // по строкам таблицы; y — от верха строки
        final List<List<Box>> boxes = new ArrayList<>();
    }

    /** Ширины столбцов — как у браузера: по содержимому, а если не влезает, поровну ужимаются «лишние» части. */
    private static Table table(List<Block> cells, Style[] styles, Measure m, float colW, float colH) {
        int cols = Math.max(1, cells.get(0).tb[4]), rows = 0;
        float[] min = new float[cols], pref = new float[cols];
        Style[] left = new Style[styles.length];
        for (int i = 0; i < styles.length; i++) {
            left[i] = styles[i].copy();
            left[i].align = LEFT;
        }
        for (Block b : cells) {
            rows = Math.max(rows, b.tb[1] + 1);
            if (b.tb[3] != 1 || b.tb[2] >= cols || b.space != 0) continue;
            Style st = styles[b.style];
            float longest = 0, natural = 0;
            for (String word : b.text.split("\\s+")) longest = Math.max(longest, m.width(st, word));
            for (Line l : blockLines(b, left, m, 100000, colH)) {
                if (l.img != null) natural = Math.max(natural, Math.min(l.iw, colW));
                for (Frag f : l.frags) natural = Math.max(natural, f.x + f.w);
            }
            float extra = 2 * b.padX + st.left + st.right + 2;
            min[b.tb[2]] = Math.max(min[b.tb[2]], longest + extra + st.indent);
            pref[b.tb[2]] = Math.max(pref[b.tb[2]], natural + extra);
        }
        float sumMin = 0, sumPref = 0;
        for (int i = 0; i < cols; i++) {
            pref[i] = Math.max(pref[i], Math.max(min[i], 16));
            min[i] = Math.max(min[i], 16);
            sumMin += min[i];
            sumPref += pref[i];
        }
        float[] x = new float[cols + 1];
        for (int i = 0; i < cols; i++) {
            float w = sumPref <= colW ? pref[i]
                    : sumMin >= colW ? min[i] * colW / sumMin
                    : min[i] + (pref[i] - min[i]) * (colW - sumMin) / (sumPref - sumMin);
            x[i + 1] = x[i] + w;
        }
        Table t = new Table();
        t.heights = new float[rows];
        for (int r = 0; r < rows; r++) {
            List<Line> ls = new ArrayList<>();
            List<Box> bx = new ArrayList<>();
            float height = 0, y = 0, prevMb = 0;
            int column = -1;
            for (Block b : cells) {
                if (b.tb[1] != r || b.tb[2] >= cols) continue;
                float cx = x[b.tb[2]], cw = x[Math.min(cols, b.tb[2] + b.tb[3])] - cx;
                if (b.tb[2] != column) {
                    column = b.tb[2];
                    y = b.padY;
                    prevMb = 0;
                    Box box = new Box();
                    box.stroke = true;
                    box.color = b.color;
                    box.x = cx;
                    box.w = cw;
                    bx.add(box);
                }
                Style st = styles[b.style];
                if (b.space != 0) continue;
                List<Line> own = blockLines(b, styles, m, Math.max(8, cw - 2 * b.padX), colH);
                if (own.isEmpty()) {
                    height = Math.max(height, y + b.padY);
                    continue;
                }
                if (y > b.padY) y += Math.max(prevMb, st.mt);
                if (b.marker != null) own.get(0).marker = b.marker;
                for (Line l : own) {
                    float dx = cx + b.padX;
                    l.x += dx;
                    for (Frag f : l.frags) f.x += dx;
                    l.cellX = cx;
                    l.cellW = cw;
                    l.markerX = dx + st.left;
                    l.y = y;
                    y += l.h;
                    ls.add(l);
                }
                prevMb = st.mb;
                height = Math.max(height, y + b.padY);
            }
            if (height == 0) height = cells.get(0).padY * 2 + styles[cells.get(0).style].lh;
            if (height > colH) return null;
            for (Box box : bx) box.h = height;
            t.heights[r] = height;
            t.lines.add(ls);
            t.boxes.add(bx);
        }
        return t;
    }

    // ------------------------------------------------------------------ позиции
    /** Координата x (внутри колонки) для смещения off в строке. */
    static float xAt(Line l, int off, Measure m) {
        float x = l.x;
        for (Frag f : l.frags) {
            if (off <= f.from) return f.x;
            if (off < f.to) return f.x + m.width(f.st, f.text.substring(0, Math.min(off - f.from, f.text.length())));
            x = f.x + f.w;
        }
        return x;
    }

    /** Смещение в блоке под точкой x строки. */
    static int offAt(Line l, float x, Measure m) {
        if (l.frags.isEmpty()) return l.from;
        for (Frag f : l.frags) {
            if (x < f.x) return f.from;
            if (x <= f.x + f.w) {
                int n = f.to - f.from;
                for (int i = 1; i <= n; i++) {
                    if (f.x + m.width(f.st, f.text.substring(0, i)) > x) return f.from + i - 1;
                }
                return f.to;
            }
        }
        return l.to;
    }
}
