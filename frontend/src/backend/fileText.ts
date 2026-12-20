// 从用户上传的字幕/讲义文件中提取纯文本（txt/md/srt/vtt/docx/pdf）

export function cleanSubtitleText(raw: string): string {
  let text = (raw || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (!text.trim()) return "";
  // 含时间轴的字幕：转成 [mm:ss] 文本，保留时间戳便于回看
  if (/-->/.test(text)) {
    const lines = text.split("\n");
    const out: string[] = [];
    let currentTime = "";
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (/^WEBVTT/i.test(line) || /^NOTE(\s|$)/i.test(line)) continue;
      const m = line.match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->/);
      const m2 = line.match(/^(\d{1,2}):(\d{2})[,.](\d{1,3})\s*-->/);
      if (m) {
        const h = Number(m[1]), mm = Number(m[2]), ss = Number(m[3]);
        const total = h * 3600 + mm * 60 + ss;
        currentTime = `[${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}]`;
        continue;
      }
      if (m2) {
        const mm = Number(m2[1]), ss = Number(m2[2]);
        const total = mm * 60 + ss;
        currentTime = `[${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}]`;
        continue;
      }
      if (!line) { currentTime = ""; continue; }
      if (/^\d+$/.test(line) && !currentTime) continue; // SRT 序号行
      if (/^[\[<]?[a-zA-Z:# ]+[\]>]?$/.test(line) && line.length < 30 && !/[\u4e00-\u9fa5]/.test(line)) continue;
      const cleaned = line.replace(/<[^>]+>/g, "").trim();
      if (!cleaned) continue;
      out.push(currentTime ? `${currentTime} ${cleaned}` : cleaned);
      currentTime = "";
    }
    return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  }
  return text
    .replace(/<[^>]+>/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function extractTextFromFile(file: File): Promise<string> {
  const name = (file.name || "").toLowerCase();
  if (/\.(txt|md|srt|vtt)$/.test(name)) {
    const raw = await file.text();
    return /\.(txt|md)$/.test(name) ? cleanSubtitleText(raw) : cleanSubtitleText(raw);
  }
  if (/\.docx$/.test(name)) {
    const mod: any = await import("mammoth/mammoth.browser.min.js");
    const mammoth = mod.default || mod;
    const arrayBuffer = await file.arrayBuffer();
    const res = await mammoth.extractRawText({ arrayBuffer });
    return String(res?.value || "").replace(/\n{3,}/g, "\n\n").trim();
  }
  if (/\.pdf$/.test(name)) {
    const pdfjs: any = await import("pdfjs-dist");
    const worker: any = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default || worker;
    const data = new Uint8Array(await file.arrayBuffer());
    const task = pdfjs.getDocument({ data });
    const pdf = await task.promise;
    const pages: string[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      let text = "";
      for (const item of content.items as any[]) {
        if (item.str) text += item.str;
        if (item.hasEOL) text += "\n";
      }
      pages.push(text.trim());
    }
    return pages.filter(Boolean).join("\n\n").replace(/\n{3,}/g, "\n\n").trim();
  }
  throw new Error("暂不支持该文件类型，请上传 .txt / .srt / .vtt / .md / .docx / .pdf");
}
