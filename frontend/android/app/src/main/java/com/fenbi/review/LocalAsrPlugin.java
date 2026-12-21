package com.fenbi.review;

import android.content.Context;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;
import org.vosk.Model;
import org.vosk.Recognizer;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.ShortBuffer;
import java.util.ArrayList;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * 本地离线语音识别（Vosk）：B站视频没有字幕时，下载音频流 → 手机本地解码 + 识别 → 带 [mm:ss] 时间戳的文字稿。
 * 全程免费、离线识别（仅首次需联网下载约 44MB 中文小模型），不依赖任何付费 ASR 接口。
 */
@CapacitorPlugin(name = "LocalAsr")
public class LocalAsrPlugin extends Plugin {
    private static final String MODEL_NAME = "vosk-model-small-cn-0.22";
    // 优先国内 ModelScope 镜像（快），失败再退回官方源
    private static final String[] MODEL_URLS = {
            "https://www.modelscope.cn/models/Bovin12/vosk-model-small-cn-0.22/resolve/master/" + MODEL_NAME + ".zip",
            "https://alphacephei.com/vosk/models/" + MODEL_NAME + ".zip",
    };
    private static final String MODEL_MARK = "am/final.mdl";
    private static final String UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

    private static Model cachedModel;
    private static final Object MODEL_LOCK = new Object();

    private File modelDir() {
        return new File(getContext().getFilesDir(), "asr/" + MODEL_NAME);
    }

    private boolean modelReady() {
        return new File(modelDir(), MODEL_MARK).exists();
    }

    private void progress(String stage, int percent, String message) {
        JSObject data = new JSObject();
        data.put("stage", stage);
        data.put("percent", percent);
        data.put("message", message);
        notifyListeners("progress", data);
    }

    @PluginMethod
    public void isModelReady(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("ready", modelReady());
        call.resolve(ret);
    }

    /** 下载并解压中文语音模型（已存在则直接返回） */
    @PluginMethod
    public void ensureModel(PluginCall call) {
        if (modelReady()) {
            JSObject ret = new JSObject();
            ret.put("ready", true);
            ret.put("dir", modelDir().getAbsolutePath());
            call.resolve(ret);
            return;
        }
        final String customUrl = call.getString("url");
        new Thread(() -> {
            File base = new File(getContext().getFilesDir(), "asr");
            File tmp = new File(base, MODEL_NAME + ".zip.tmp");
            try {
                if (!base.exists() && !base.mkdirs()) throw new IOException("无法创建模型目录");
                String lastErr = "";
                String[] urls = customUrl != null && !customUrl.isEmpty() ? new String[]{customUrl} : MODEL_URLS;
                boolean downloaded = false;
                for (int i = 0; i < urls.length && !downloaded; i++) {
                    try {
                        progress("model", 0, "正在下载中文语音模型（约 44MB，仅首次需要）...");
                        download(urls[i], tmp, null, "model", 0, 70, "下载语音模型");
                        downloaded = true;
                    } catch (Exception e) {
                        lastErr = e.getMessage() == null ? String.valueOf(e) : e.getMessage();
                    }
                }
                if (!downloaded) throw new IOException(lastErr.isEmpty() ? "所有下载源均失败" : lastErr);
                progress("model", 72, "正在解压语音模型...");
                unzip(tmp, base);
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
                if (!modelReady()) throw new IOException("模型解压后缺少 " + MODEL_MARK);
                progress("model", 100, "语音模型已就绪");
                JSObject ret = new JSObject();
                ret.put("ready", true);
                ret.put("dir", modelDir().getAbsolutePath());
                call.resolve(ret);
            } catch (Exception e) {
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
                call.reject("语音模型准备失败：" + e.getMessage());
            }
        }).start();
    }

    /** 下载音频流并在本地识别成带时间戳的文字稿 */
    @PluginMethod
    public void transcribe(PluginCall call) {
        final String audioUrl = call.getString("url");
        if (audioUrl == null || audioUrl.isEmpty()) {
            call.reject("缺少音频地址");
            return;
        }
        if (!modelReady()) {
            call.reject("语音模型尚未下载，请先调用 ensureModel");
            return;
        }
        final String referer = call.getString("referer", "https://www.bilibili.com/");
        new Thread(() -> {
            File audio = new File(getContext().getCacheDir(), "asr_audio_" + System.currentTimeMillis() + ".m4a");
            try {
                progress("audio", 0, "正在下载视频音频...");
                download(audioUrl, audio, referer, "audio", 0, 15, "下载音频");
                progress("audio", 16, "正在解码音频...");
                Model model = getModel();
                String text = runAsr(audio, model);
                if (text.trim().isEmpty()) throw new IOException("没有识别到有效语音内容（可能是纯音乐 / 无人声）");
                progress("asr", 100, "语音识别完成");
                JSObject ret = new JSObject();
                ret.put("text", text);
                ret.put("lines", text.split("\n").length);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("语音识别失败：" + e.getMessage());
            } finally {
                //noinspection ResultOfMethodCallIgnored
                audio.delete();
            }
        }).start();
    }

    private Model getModel() throws IOException {
        synchronized (MODEL_LOCK) {
            if (cachedModel == null) {
                cachedModel = new Model(modelDir().getAbsolutePath());
            }
            return cachedModel;
        }
    }

    /** 下载文件（带进度回调），headers 为额外请求头（可为空） */
    private void download(String urlStr, File out, String referer, String stage, int from, int to, String label) throws IOException {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setInstanceFollowRedirects(true);
        conn.setConnectTimeout(20000);
        conn.setReadTimeout(60000);
        conn.setRequestProperty("User-Agent", UA);
        if (referer != null) conn.setRequestProperty("Referer", referer);
        int code = conn.getResponseCode();
        if (code != 200) throw new IOException("下载失败 HTTP " + code);
        long total = conn.getContentLengthLong();
        try (InputStream in = conn.getInputStream(); FileOutputStream fos = new FileOutputStream(out)) {
            byte[] buf = new byte[65536];
            int n;
            long done = 0;
            long lastNotify = 0;
            while ((n = in.read(buf)) > 0) {
                fos.write(buf, 0, n);
                done += n;
                long now = System.currentTimeMillis();
                if (now - lastNotify > 400) {
                    lastNotify = now;
                    int pct = total > 0 ? (int) (done * 100 / total) : 0;
                    int overall = from + (to - from) * pct / 100;
                    String msg = total > 0
                            ? label + " " + (done / 1024 / 1024) + "/" + (total / 1024 / 1024) + " MB"
                            : label + " " + (done / 1024) + " KB";
                    progress(stage, overall, msg);
                }
            }
        } finally {
            conn.disconnect();
        }
    }

    private void unzip(File zip, File dest) throws IOException {
        String destPath = dest.getCanonicalPath();
        try (ZipInputStream zis = new ZipInputStream(new BufferedInputStream(new FileInputStream(zip)))) {
            ZipEntry e;
            byte[] buf = new byte[65536];
            while ((e = zis.getNextEntry()) != null) {
                File f = new File(dest, e.getName());
                if (!f.getCanonicalPath().startsWith(destPath)) continue;
                if (e.isDirectory()) {
                    //noinspection ResultOfMethodCallIgnored
                    f.mkdirs();
                } else {
                    File parent = f.getParentFile();
                    if (parent != null) {
                        //noinspection ResultOfMethodCallIgnored
                        parent.mkdirs();
                    }
                    try (FileOutputStream fos = new FileOutputStream(f)) {
                        int n;
                        while ((n = zis.read(buf)) > 0) fos.write(buf, 0, n);
                    }
                }
            }
        }
    }

    private static class Word {
        final String word;
        final double start;
        final double end;

        Word(String word, double start, double end) {
            this.word = word;
            this.start = start;
            this.end = end;
        }
    }

    /** 解码 m4a(AAC) → 16k 单声道 PCM → 送 Vosk 识别 → 拼成带 [mm:ss] 的文字稿 */
    private String runAsr(File audio, Model model) throws Exception {
        MediaExtractor ex = new MediaExtractor();
        ex.setDataSource(audio.getAbsolutePath());
        int track = -1;
        MediaFormat fmt = null;
        for (int i = 0; i < ex.getTrackCount(); i++) {
            MediaFormat f = ex.getTrackFormat(i);
            String mime = f.getString(MediaFormat.KEY_MIME);
            if (mime != null && mime.startsWith("audio/")) {
                track = i;
                fmt = f;
                break;
            }
        }
        if (track < 0 || fmt == null) {
            ex.release();
            throw new IOException("音频文件里没有音轨");
        }
        ex.selectTrack(track);
        long durationUs = fmt.containsKey(MediaFormat.KEY_DURATION) ? fmt.getLong(MediaFormat.KEY_DURATION) : 0;
        int sampleRate = fmt.getInteger(MediaFormat.KEY_SAMPLE_RATE);
        int channels = fmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
        String mime = fmt.getString(MediaFormat.KEY_MIME);
        MediaCodec codec = MediaCodec.createDecoderByType(mime);
        codec.configure(fmt, null, null, 0);
        codec.start();

        Recognizer rec = new Recognizer(model, 16000f);
        rec.setWords(true);
        Resampler resampler = new Resampler(sampleRate, channels, 16000);
        short[] feed = new short[16000];
        int feedLen = 0;
        List<Word> words = new ArrayList<>();
        MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
        boolean inputDone = false;
        boolean outputDone = false;
        long lastNotify = 0;
        int lastPercent = -1;
        try {
            while (!outputDone) {
                if (!inputDone) {
                    int inIdx = codec.dequeueInputBuffer(10000);
                    if (inIdx >= 0) {
                        ByteBuffer inBuf = codec.getInputBuffer(inIdx);
                        int size = inBuf == null ? -1 : ex.readSampleData(inBuf, 0);
                        if (size < 0) {
                            codec.queueInputBuffer(inIdx, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                            inputDone = true;
                        } else {
                            long pts = ex.getSampleTime();
                            codec.queueInputBuffer(inIdx, 0, size, pts, 0);
                            ex.advance();
                        }
                    }
                }
                int outIdx = codec.dequeueOutputBuffer(info, 10000);
                if (outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    MediaFormat of = codec.getOutputFormat();
                    sampleRate = of.getInteger(MediaFormat.KEY_SAMPLE_RATE);
                    channels = of.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
                    resampler = new Resampler(sampleRate, channels, 16000);
                    continue;
                }
                if (outIdx >= 0) {
                    if (info.size > 0) {
                        ByteBuffer outBuf = codec.getOutputBuffer(outIdx);
                        if (outBuf != null) {
                            outBuf.position(info.offset);
                            outBuf.limit(info.offset + info.size);
                            short[] pcm = resampler.process(outBuf, info.size);
                            for (short s : pcm) {
                                feed[feedLen++] = s;
                                if (feedLen == feed.length) {
                                    if (rec.acceptWaveForm(feed, feedLen)) collectWords(rec.getResult(), words);
                                    feedLen = 0;
                                }
                            }
                        }
                    }
                    codec.releaseOutputBuffer(outIdx, false);
                    if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) outputDone = true;
                    if (durationUs > 0 && System.currentTimeMillis() - lastNotify > 500) {
                        lastNotify = System.currentTimeMillis();
                        int pct = 17 + (int) (Math.min(1.0, (double) info.presentationTimeUs / durationUs) * 80);
                        if (pct > lastPercent) {
                            lastPercent = pct;
                            int sec = (int) (info.presentationTimeUs / 1000000L);
                            int totalSec = (int) (durationUs / 1000000L);
                            progress("asr", pct, "本地识别中 " + pct + "%（" + fmtTime(sec) + " / " + fmtTime(totalSec) + "）");
                        }
                    }
                }
            }
            if (feedLen > 0) {
                if (rec.acceptWaveForm(feed, feedLen)) collectWords(rec.getResult(), words);
            }
            collectWords(rec.getFinalResult(), words);
        } finally {
            try { rec.close(); } catch (Exception ignored) { }
            try { codec.stop(); codec.release(); } catch (Exception ignored) { }
            try { ex.release(); } catch (Exception ignored) { }
        }
        return buildText(words);
    }

    private static String fmtTime(int sec) {
        int m = sec / 60;
        int s = sec % 60;
        return String.format(java.util.Locale.US, "%02d:%02d", m, s);
    }

    private void collectWords(String json, List<Word> out) {
        if (json == null || json.isEmpty()) return;
        try {
            JSONObject o = new JSONObject(json);
            JSONArray arr = o.optJSONArray("result");
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject w = arr.getJSONObject(i);
                    String word = w.optString("word", "").trim();
                    if (word.isEmpty()) continue;
                    out.add(new Word(word, w.optDouble("start", -1), w.optDouble("end", -1)));
                }
            } else {
                String text = o.optString("text", "").trim();
                if (!text.isEmpty()) out.add(new Word(text, -1, -1));
            }
        } catch (Exception ignored) {
        }
    }

    private static boolean isAsciiAlnum(char c) {
        return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9');
    }

    /** 按停顿（>1.2 秒）或长度（>42 字）切行，每行前加 [mm:ss] */
    private String buildText(List<Word> words) {
        StringBuilder sb = new StringBuilder();
        StringBuilder cur = new StringBuilder();
        double lineStart = -1;
        double lastEnd = -1;
        int curLen = 0;
        for (Word w : words) {
            String t = w.word == null ? "" : w.word.trim();
            if (t.isEmpty()) continue;
            boolean needBreak = false;
            if (lineStart >= 0) {
                if (w.start >= 0 && lastEnd >= 0 && w.start - lastEnd > 1.2) needBreak = true;
                else if (curLen >= 42) needBreak = true;
            }
            if (needBreak) {
                appendLine(sb, lineStart, cur);
                cur.setLength(0);
                curLen = 0;
                lineStart = -1;
            }
            if (lineStart < 0) lineStart = Math.max(0, w.start);
            if (cur.length() > 0 && isAsciiAlnum(cur.charAt(cur.length() - 1)) && isAsciiAlnum(t.charAt(0))) {
                cur.append(' ');
            }
            cur.append(t);
            curLen += t.length();
            if (w.end >= 0) lastEnd = w.end;
        }
        if (cur.length() > 0) appendLine(sb, lineStart, cur);
        return sb.toString().trim();
    }

    private void appendLine(StringBuilder sb, double start, StringBuilder cur) {
        if (cur.length() == 0) return;
        int sec = (int) Math.max(0, Math.floor(start));
        sb.append('[').append(fmtTime(sec)).append("] ").append(cur).append('\n');
    }

    /** 把任意采样率/声道数的 PCM 16bit 流转成 16k 单声道（线性插值，跨块连续） */
    private static class Resampler {
        final double ratio;
        final int channels;
        double srcPos = 0;
        short prevLast = 0;
        boolean hasPrev = false;

        Resampler(int inRate, int channels, int outRate) {
            this.ratio = (double) inRate / (double) outRate;
            this.channels = Math.max(1, channels);
        }

        short[] process(ByteBuffer buf, int byteSize) {
            // AAC 解码输出为 16bit PCM，按小端读取
            ShortBuffer sbuf = buf.order(ByteOrder.LITTLE_ENDIAN).asShortBuffer();
            int frames = byteSize / (2 * channels);
            if (frames <= 0) return new short[0];
            int n = frames + (hasPrev ? 1 : 0);
            short[] arr = new short[n];
            if (hasPrev) arr[0] = prevLast;
            int base = hasPrev ? 1 : 0;
            for (int i = 0; i < frames; i++) {
                int sum = 0;
                for (int c = 0; c < channels; c++) sum += sbuf.get(i * channels + c);
                arr[base + i] = (short) (sum / channels);
            }
            ShortBuffer out = ShortBuffer.allocate((int) Math.ceil(n / ratio) + 8);
            while (srcPos + 1 < n) {
                int i0 = (int) srcPos;
                double frac = srcPos - i0;
                double v = arr[i0] * (1.0 - frac) + arr[i0 + 1] * frac;
                int iv = (int) Math.round(v);
                if (iv > 32767) iv = 32767;
                if (iv < -32768) iv = -32768;
                out.put((short) iv);
                srcPos += ratio;
            }
            prevLast = arr[n - 1];
            hasPrev = true;
            srcPos = srcPos - (n - 1);
            out.flip();
            short[] res = new short[out.remaining()];
            out.get(res);
            return res;
        }
    }
}
