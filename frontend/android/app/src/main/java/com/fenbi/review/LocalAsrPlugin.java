package com.fenbi.review;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.pm.PackageManager;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.os.Build;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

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
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * 本地离线语音识别（Vosk）：B站视频没有字幕时，下载音频流 → 手机本地解码 + 识别 → 带 [mm:ss] 时间戳的文字稿。
 *
 * v1.9.0 起改为「任务（job）」模式：
 * - 识别在后台线程 + 前台服务（AsrService）里跑，切到后台 / 锁屏 / 离开页面都不会中断；
 * - 每处理约 2.5 秒就把「已识别词 + 音频位置」写入断点文件，暂停、被杀进程后可继续识别；
 * - 前端通过 startJob / getJob / pauseJob 查询与恢复任务，不再依赖一次性的回调结果。
 *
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

    private static final Object JOB_LOCK = new Object();
    private static volatile LocalAsrPlugin instance;
    private static volatile JobState activeState;
    private static volatile boolean pauseRequested = false;

    private File modelDir() {
        return new File(getContext().getFilesDir(), "asr/" + MODEL_NAME);
    }

    private boolean modelReady() {
        return new File(modelDir(), MODEL_MARK).exists();
    }

    @Override
    public void load() {
        super.load();
        instance = this;
    }

    // ── 任务数据结构 ═════════════════════════════════════════════════════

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

    private static class JobState {
        String id = "";
        String url = "";
        String referer = "";
        String title = "";
        String status = "";   // running / paused / done / error
        String message = "";
        String text = "";
        String error = "";
        int percent = 0;
        long updatedAt = 0;
        long lastSavedAt = 0;
    }

    private static class Checkpoint {
        long positionUs = 0;
        long durationUs = 0;
        List<Word> words = new ArrayList<>();
    }

    private static long now() {
        return System.currentTimeMillis();
    }

    private static String safeId(String raw) {
        return raw == null ? "" : raw.replaceAll("[^A-Za-z0-9_.-]", "_");
    }

    private File jobsRoot() {
        return new File(getContext().getFilesDir(), "asr_jobs");
    }

    private File jobDir(String jobId) {
        return new File(jobsRoot(), safeId(jobId));
    }

    private static File fileOf(File dir, String name) {
        return new File(dir, name);
    }

    private JobState loadDiskState(File dir) {
        File f = fileOf(dir, "state.json");
        if (!f.exists()) return null;
        try {
            JSONObject o = new JSONObject(readText(f));
            JobState st = new JobState();
            st.id = o.optString("id", dir.getName());
            st.url = o.optString("url", "");
            st.referer = o.optString("referer", "");
            st.title = o.optString("title", "");
            st.status = o.optString("status", "");
            st.message = o.optString("message", "");
            st.text = o.optString("text", "");
            st.error = o.optString("error", "");
            st.percent = o.optInt("percent", 0);
            st.updatedAt = o.optLong("updatedAt", 0);
            return st;
        } catch (Exception e) {
            return null;
        }
    }

    private void saveState(File dir, JobState st) {
        try {
            if (!dir.exists()) {
                //noinspection ResultOfMethodCallIgnored
                dir.mkdirs();
            }
            JSONObject o = new JSONObject();
            o.put("id", st.id);
            o.put("url", st.url);
            o.put("referer", st.referer);
            o.put("title", st.title);
            o.put("status", st.status);
            o.put("message", st.message);
            o.put("text", st.text);
            o.put("error", st.error);
            o.put("percent", st.percent);
            o.put("updatedAt", st.updatedAt);
            writeAtomic(fileOf(dir, "state.json"), o.toString());
            st.lastSavedAt = now();
        } catch (Exception ignored) {
        }
    }

    private void saveStateThrottled(File dir, JobState st) {
        if (now() - st.lastSavedAt > 900) saveState(dir, st);
    }

    private Checkpoint loadCheckpoint(File dir) {
        Checkpoint cp = new Checkpoint();
        File f = fileOf(dir, "checkpoint.json");
        if (!f.exists()) return cp;
        try {
            JSONObject o = new JSONObject(readText(f));
            cp.positionUs = o.optLong("positionUs", 0);
            cp.durationUs = o.optLong("durationUs", 0);
            JSONArray arr = o.optJSONArray("words");
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) {
                    JSONArray w = arr.optJSONArray(i);
                    if (w == null) continue;
                    String word = w.optString(0, "");
                    if (word.isEmpty()) continue;
                    cp.words.add(new Word(word, w.optDouble(1, -1), w.optDouble(2, -1)));
                }
            }
        } catch (Exception ignored) {
        }
        return cp;
    }

    private void saveCheckpoint(File dir, long positionUs, long durationUs, List<Word> words) {
        try {
            if (!dir.exists()) {
                //noinspection ResultOfMethodCallIgnored
                dir.mkdirs();
            }
            JSONObject o = new JSONObject();
            o.put("positionUs", positionUs);
            o.put("durationUs", durationUs);
            JSONArray arr = new JSONArray();
            for (Word w : words) {
                JSONArray a = new JSONArray();
                a.put(w.word);
                a.put(w.start);
                a.put(w.end);
                arr.put(a);
            }
            o.put("words", arr);
            writeAtomic(fileOf(dir, "checkpoint.json"), o.toString());
        } catch (Exception ignored) {
        }
    }

    private JSObject stateToJs(JobState st, File dir) {
        JSObject o = new JSObject();
        o.put("jobId", st.id);
        o.put("status", st.status);
        o.put("percent", st.percent);
        o.put("message", st.message);
        o.put("text", st.text);
        o.put("error", st.error);
        o.put("lines", st.text == null || st.text.isEmpty() ? 0 : st.text.split("\n").length);
        o.put("hasCheckpoint", new File(dir, "checkpoint.json").exists());
        return o;
    }

    private JSObject readStateForApi(String jobId) {
        String id = safeId(jobId);
        JobState live = activeState;
        if (live != null && live.id.equals(id) && "running".equals(live.status)) {
            return stateToJs(live, jobDir(id));
        }
        File dir = jobDir(id);
        JobState st = loadDiskState(dir);
        if (st == null) {
            JSObject o = new JSObject();
            o.put("jobId", "");
            return o;
        }
        if ("running".equals(st.status)) {
            // 进程被杀 / 服务异常结束：保留断点，标记为可继续
            st.status = "paused";
            st.message = "上次识别被中断，可继续识别";
            st.updatedAt = now();
            saveState(dir, st);
        }
        return stateToJs(st, dir);
    }

    // ── JS 可调用的插件方法 ═════════════════════════════════════════════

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
                        downloadSimple(urls[i], tmp, null, "model", 0, 70, "下载语音模型");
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

    /** 开始（或从断点继续）识别任务；立即返回任务状态，后续用 getJob 轮询 / progress 事件 */
    @PluginMethod
    public void startJob(PluginCall call) {
        final String jobId = safeId(call.getString("jobId", ""));
        final String url = call.getString("url", "");
        final String referer = call.getString("referer", "https://www.bilibili.com/");
        final String title = call.getString("title", "");
        if (jobId.isEmpty()) {
            call.reject("缺少任务 ID");
            return;
        }
        if (url == null || url.isEmpty()) {
            call.reject("缺少音频地址");
            return;
        }
        if (!modelReady()) {
            call.reject("语音模型尚未下载，请先调用 ensureModel");
            return;
        }
        final File dir = jobDir(jobId);
        final Context appCtx = getContext().getApplicationContext();
        synchronized (JOB_LOCK) {
            if (activeState != null && "running".equals(activeState.status)) {
                if (activeState.id.equals(jobId)) {
                    call.resolve(stateToJs(activeState, dir));
                    return;
                }
                call.reject("已有其他视频正在识别，请等它完成或先暂停");
                return;
            }
            JobState prev = loadDiskState(dir);
            if (prev != null && "done".equals(prev.status) && prev.text != null && !prev.text.trim().isEmpty()) {
                call.resolve(stateToJs(prev, dir));
                return;
            }
            JobState st = prev != null ? prev : new JobState();
            int keepPercent = (prev != null && prev.percent > 0 && prev.percent < 100) ? prev.percent : 0;
            st.id = jobId;
            st.url = url;
            st.referer = referer == null ? "" : referer;
            st.title = title == null ? "" : title;
            st.status = "running";
            st.text = "";
            st.error = "";
            st.message = "准备中...";
            st.percent = keepPercent;
            st.updatedAt = now();
            st.lastSavedAt = 0;
            activeState = st;
            pauseRequested = false;
            saveState(dir, st);
            requestNotificationPermission();
            Thread t = new Thread(() -> runJob(st, dir, appCtx), "asr-job-" + jobId);
            t.start();
            call.resolve(stateToJs(st, dir));
        }
    }

    /** 查询任务状态：运行中返回实时状态，否则返回落盘状态（done/paused/error） */
    @PluginMethod
    public void getJob(PluginCall call) {
        String jobId = call.getString("jobId", "");
        if (jobId == null || jobId.isEmpty()) {
            call.reject("缺少任务 ID");
            return;
        }
        call.resolve(readStateForApi(jobId));
    }

    /** 查询最近的一个任务（用于重进页面 / 重启 App 后恢复界面） */
    @PluginMethod
    public void getLatestJob(PluginCall call) {
        JobState live = activeState;
        if (live != null) {
            call.resolve(stateToJs(live, jobDir(live.id)));
            return;
        }
        File root = jobsRoot();
        File[] dirs = root.isDirectory() ? root.listFiles() : null;
        JobState latest = null;
        File latestDir = null;
        if (dirs != null) {
            for (File d : dirs) {
                if (!d.isDirectory()) continue;
                JobState st = loadDiskState(d);
                if (st == null) continue;
                if (latest == null || st.updatedAt > latest.updatedAt) {
                    latest = st;
                    latestDir = d;
                }
            }
        }
        if (latest == null) {
            JSObject o = new JSObject();
            o.put("jobId", "");
            call.resolve(o);
            return;
        }
        if ("running".equals(latest.status)) {
            latest.status = "paused";
            latest.message = "上次识别被中断，可继续识别";
            latest.updatedAt = now();
            saveState(latestDir, latest);
        }
        call.resolve(stateToJs(latest, latestDir));
    }

    /** 暂停当前任务：把已识别的词和位置保存为断点，之后 startJob 会从断点继续 */
    @PluginMethod
    public void pauseJob(PluginCall call) {
        String jobId = safeId(call.getString("jobId", ""));
        synchronized (JOB_LOCK) {
            if (activeState != null && activeState.id.equals(jobId) && "running".equals(activeState.status)) {
                pauseRequested = true;
                JSObject o = stateToJs(activeState, jobDir(jobId));
                o.put("pauseRequested", true);
                call.resolve(o);
                return;
            }
        }
        call.resolve(readStateForApi(jobId));
    }

    /** 删除某个任务的断点与结果（释放空间）；运行中的任务需先暂停 */
    @PluginMethod
    public void discardJob(PluginCall call) {
        String jobId = safeId(call.getString("jobId", ""));
        synchronized (JOB_LOCK) {
            if (activeState != null && activeState.id.equals(jobId) && "running".equals(activeState.status)) {
                pauseRequested = true;
                call.reject("任务正在停止，请稍后再清除");
                return;
            }
        }
        deleteDir(jobDir(jobId));
        JSObject ret = new JSObject();
        ret.put("discarded", true);
        call.resolve(ret);
    }

    // ── 后台任务执行 ═════════════════════════════════════════════════════

    private void runJob(JobState st, File dir, Context ctx) {
        AsrService.start(ctx, "正在准备音频...");
        try {
            if (!dir.exists() && !dir.mkdirs()) throw new IOException("无法创建任务目录");
            File audio = fileOf(dir, "audio.m4a");
            File audioOk = fileOf(dir, "audio.ok");
            if (!audio.exists() || !audioOk.exists() || audio.length() < 1024) {
                //noinspection ResultOfMethodCallIgnored
                audio.delete();
                //noinspection ResultOfMethodCallIgnored
                audioOk.delete();
                emitProgress(st, dir, ctx, "download", 0, "正在下载视频音频...");
                downloadJob(st, dir, ctx, st.url, audio, st.referer, "download", 0, 15, "下载音频");
                new FileOutputStream(audioOk).close();
            }
            if (pauseRequested) {
                finishPaused(st, dir, ctx);
                return;
            }
            emitProgress(st, dir, ctx, "asr", Math.max(st.percent, 16), "正在解码音频...");
            Checkpoint cp = loadCheckpoint(dir);
            Model model = getModel();
            String text = runAsr(st, dir, ctx, audio, model, cp);
            if (text == null) {
                finishPaused(st, dir, ctx);
                return;
            }
            if (text.trim().isEmpty()) throw new IOException("没有识别到有效语音内容（可能是纯音乐 / 无人声）");
            st.text = text;
            st.status = "done";
            st.percent = 100;
            st.error = "";
            st.message = "语音识别完成";
            st.updatedAt = now();
            saveState(dir, st);
            // 完成后清理音频和断点，只保留结果（state.json）
            //noinspection ResultOfMethodCallIgnored
            fileOf(dir, "checkpoint.json").delete();
            //noinspection ResultOfMethodCallIgnored
            audio.delete();
            //noinspection ResultOfMethodCallIgnored
            audioOk.delete();
            AsrService.stop(ctx);
            AsrService.notifyDone(ctx, "识别完成：" + text.split("\n").length + " 行，点击回到 App 查看文字稿");
            notifyJobDone(st, dir);
        } catch (Exception e) {
            String msg = e.getMessage() == null ? String.valueOf(e) : e.getMessage();
            st.status = "error";
            st.error = msg;
            st.message = "识别失败：" + msg;
            st.updatedAt = now();
            saveState(dir, st);
            AsrService.stop(ctx);
            notifyJobDone(st, dir);
        } finally {
            synchronized (JOB_LOCK) {
                if (activeState == st) {
                    activeState = null;
                    pauseRequested = false;
                }
            }
        }
    }

    private void finishPaused(JobState st, File dir, Context ctx) {
        st.status = "paused";
        st.message = "已暂停（已完成 " + st.percent + "%），可继续识别";
        st.updatedAt = now();
        saveState(dir, st);
        AsrService.stop(ctx);
        AsrService.update(ctx, st.message);
        notifyJobDone(st, dir);
    }

    private void emitProgress(JobState st, File dir, Context ctx, String stage, int percent, String message) {
        st.percent = Math.max(0, Math.min(100, percent));
        st.message = message;
        st.updatedAt = now();
        saveStateThrottled(dir, st);
        LocalAsrPlugin inst = instance;
        if (inst != null) {
            JSObject data = new JSObject();
            data.put("jobId", st.id);
            data.put("stage", stage);
            data.put("percent", st.percent);
            data.put("message", message);
            try {
                inst.notifyListeners("progress", data);
            } catch (Exception ignored) {
            }
        }
        AsrService.update(ctx, message);
    }

    private void notifyJobDone(JobState st, File dir) {
        LocalAsrPlugin inst = instance;
        if (inst == null) return;
        JSObject data = stateToJs(st, dir);
        data.put("stage", "done");
        try {
            inst.notifyListeners("jobDone", data);
        } catch (Exception ignored) {
        }
    }

    private void requestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33) {
            try {
                Context ctx = getContext();
                if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    Activity act = getActivity();
                    if (act != null) {
                        act.runOnUiThread(() -> ActivityCompat.requestPermissions(act, new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1001));
                    }
                }
            } catch (Exception ignored) {
            }
        }
    }

    private Model getModel() throws IOException {
        synchronized (MODEL_LOCK) {
            if (cachedModel == null) {
                cachedModel = new Model(modelDir().getAbsolutePath());
            }
            return cachedModel;
        }
    }

    /** 下载音频（带任务进度） */
    private void downloadJob(JobState st, File dir, Context ctx, String urlStr, File out, String referer, String stage, int from, int to, String label) throws IOException {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setInstanceFollowRedirects(true);
        conn.setConnectTimeout(20000);
        conn.setReadTimeout(60000);
        conn.setRequestProperty("User-Agent", UA);
        if (referer != null && !referer.isEmpty()) conn.setRequestProperty("Referer", referer);
        int code = conn.getResponseCode();
        if (code != 200) {
            conn.disconnect();
            throw new IOException("下载失败 HTTP " + code);
        }
        long total = conn.getContentLengthLong();
        try (InputStream in = conn.getInputStream(); FileOutputStream fos = new FileOutputStream(out)) {
            byte[] buf = new byte[65536];
            int n;
            long done = 0;
            long lastNotify = 0;
            while ((n = in.read(buf)) > 0) {
                fos.write(buf, 0, n);
                done += n;
                long t = System.currentTimeMillis();
                if (t - lastNotify > 400) {
                    lastNotify = t;
                    int pct = total > 0 ? (int) (done * 100 / total) : 0;
                    int overall = from + (to - from) * pct / 100;
                    String msg = total > 0
                            ? label + " " + (done / 1024 / 1024) + "/" + (total / 1024 / 1024) + " MB"
                            : label + " " + (done / 1024) + " KB";
                    emitProgress(st, dir, ctx, stage, overall, msg);
                }
            }
        } finally {
            conn.disconnect();
        }
    }

    private void downloadSimple(String urlStr, File out, String referer, String stage, int from, int to, String label) throws IOException {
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
                long t = System.currentTimeMillis();
                if (t - lastNotify > 400) {
                    lastNotify = t;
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

    private void progress(String stage, int percent, String message) {
        LocalAsrPlugin inst = instance;
        if (inst == null) return;
        JSObject data = new JSObject();
        data.put("stage", stage);
        data.put("percent", percent);
        data.put("message", message);
        try {
            inst.notifyListeners("progress", data);
        } catch (Exception ignored) {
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

    // ── 解码 + 识别（带断点）════════════════════════════════════════════

    /**
     * 解码 m4a(AAC) → 16k 单声道 PCM → 送 Vosk 识别。
     * 返回识别文本；若被暂停则保存断点并返回 null。
     */
    private String runAsr(JobState st, File dir, Context ctx, File audio, Model model, Checkpoint cp) throws Exception {
        MediaExtractor ex = new MediaExtractor();
        ex.setDataSource(audio.getAbsolutePath());
        int track = -1;
        MediaFormat fmt = null;
        for (int i = 0; i < ex.getTrackCount(); i++) {
            MediaFormat f = ex.getTrackFormat(i);
            String m = f.getString(MediaFormat.KEY_MIME);
            if (m != null && m.startsWith("audio/")) {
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
        long fmtDurationUs = fmt.containsKey(MediaFormat.KEY_DURATION) ? fmt.getLong(MediaFormat.KEY_DURATION) : 0;
        long durationUs = fmtDurationUs > 0 ? fmtDurationUs : cp.durationUs;
        int sampleRate = fmt.containsKey(MediaFormat.KEY_SAMPLE_RATE) ? fmt.getInteger(MediaFormat.KEY_SAMPLE_RATE) : 44100;
        int channels = fmt.containsKey(MediaFormat.KEY_CHANNEL_COUNT) ? fmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT) : 2;
        String mime = fmt.getString(MediaFormat.KEY_MIME);

        List<Word> words = new ArrayList<>(cp.words);
        double lastWordEndSec = 0;
        for (Word w : words) {
            if (w.end > lastWordEndSec) lastWordEndSec = w.end;
        }
        long resumePosUs = Math.max(0, cp.positionUs);
        double offsetSec = 0;
        double minAbsSec = -1;
        if (resumePosUs > 0) {
            // 已接近结尾：直接收尾，避免重复处理
            if (durationUs > 0 && resumePosUs >= durationUs - 250000L) {
                ex.release();
                Collections.sort(words, WORD_ORDER);
                return buildText(words);
            }
            ex.seekTo(resumePosUs, MediaExtractor.SEEK_TO_CLOSEST_SYNC);
            long actual = ex.getSampleTime();
            if (actual < 0) actual = resumePosUs;
            offsetSec = actual / 1e6;
            minAbsSec = resumePosUs / 1e6 - 0.2;
        }

        MediaCodec codec = MediaCodec.createDecoderByType(mime);
        codec.configure(fmt, null, null, 0);
        codec.start();

        Recognizer rec = new Recognizer(model, 16000f);
        rec.setWords(true);
        Resampler resampler = new Resampler(sampleRate, channels, 16000);
        short[] feed = new short[16000];
        int feedLen = 0;
        MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
        boolean inputDone = false;
        boolean outputDone = false;
        boolean paused = false;
        long lastNotify = 0;
        long lastCp = 0;
        long lastPtsUs = resumePosUs;
        int lastPercent = -1;
        try {
            while (!outputDone) {
                if (pauseRequested) {
                    paused = true;
                    break;
                }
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
                    sampleRate = of.containsKey(MediaFormat.KEY_SAMPLE_RATE) ? of.getInteger(MediaFormat.KEY_SAMPLE_RATE) : sampleRate;
                    channels = of.containsKey(MediaFormat.KEY_CHANNEL_COUNT) ? of.getInteger(MediaFormat.KEY_CHANNEL_COUNT) : channels;
                    resampler = new Resampler(sampleRate, channels, 16000);
                    continue;
                }
                if (outIdx >= 0) {
                    if (info.size > 0) {
                        if (info.presentationTimeUs > lastPtsUs) lastPtsUs = info.presentationTimeUs;
                        ByteBuffer outBuf = codec.getOutputBuffer(outIdx);
                        if (outBuf != null) {
                            outBuf.position(info.offset);
                            outBuf.limit(info.offset + info.size);
                            short[] pcm = resampler.process(outBuf, info.size);
                            for (short s : pcm) {
                                feed[feedLen++] = s;
                                if (feedLen == feed.length) {
                                    if (rec.acceptWaveForm(feed, feedLen)) {
                                        double before = maxEnd(words);
                                        collectWords(rec.getResult(), words, offsetSec, minAbsSec);
                                        lastWordEndSec = Math.max(lastWordEndSec, Math.max(before, maxEnd(words)));
                                    }
                                    feedLen = 0;
                                }
                            }
                        }
                    }
                    codec.releaseOutputBuffer(outIdx, false);
                    if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) outputDone = true;

                    long t = System.currentTimeMillis();
                    if (durationUs > 0 && t - lastNotify > 500) {
                        lastNotify = t;
                        int pct = 16 + (int) (Math.min(1.0, (double) lastPtsUs / durationUs) * 80);
                        if (pct > lastPercent) {
                            lastPercent = pct;
                            int sec = (int) (lastPtsUs / 1000000L);
                            int totalSec = (int) (durationUs / 1000000L);
                            emitProgress(st, dir, ctx, "asr", pct, "本地识别中 " + pct + "%（" + fmtTime(sec) + " / " + fmtTime(totalSec) + "）");
                        }
                    }
                    // 周期性写断点：记住已识别的词和对应音频位置
                    if (!paused && t - lastCp > 2500) {
                        lastCp = t;
                        long cpPos = lastWordEndSec > 0 ? (long) (lastWordEndSec * 1e6) : 0;
                        if (cpPos < resumePosUs) cpPos = resumePosUs;
                        saveCheckpoint(dir, cpPos, durationUs, words);
                    }
                }
            }

            if (paused) {
                if (feedLen > 0) {
                    rec.acceptWaveForm(feed, feedLen);
                    feedLen = 0;
                }
                collectWords(rec.getFinalResult(), words, offsetSec, minAbsSec);
                Collections.sort(words, WORD_ORDER);
                long pausePos = Math.max(lastPtsUs, resumePosUs);
                if (durationUs > 0 && pausePos > durationUs) pausePos = durationUs;
                saveCheckpoint(dir, pausePos, durationUs, words);
                st.percent = durationUs > 0 ? Math.max(st.percent, 16 + (int) (Math.min(1.0, (double) pausePos / durationUs) * 80)) : st.percent;
                return null;
            }

            if (feedLen > 0) {
                if (rec.acceptWaveForm(feed, feedLen)) collectWords(rec.getResult(), words, offsetSec, minAbsSec);
            }
            collectWords(rec.getFinalResult(), words, offsetSec, minAbsSec);
        } finally {
            try { rec.close(); } catch (Exception ignored) { }
            try { codec.stop(); } catch (Exception ignored) { }
            try { codec.release(); } catch (Exception ignored) { }
            try { ex.release(); } catch (Exception ignored) { }
        }
        Collections.sort(words, WORD_ORDER);
        return buildText(words);
    }

    private static final Comparator<Word> WORD_ORDER = (a, b) -> {
        double sa = a.start < 0 ? Double.MAX_VALUE : a.start;
        double sb = b.start < 0 ? Double.MAX_VALUE : b.start;
        return Double.compare(sa, sb);
    };

    private static double maxEnd(List<Word> words) {
        double m = 0;
        for (Word w : words) if (w.end > m) m = w.end;
        return m;
    }

    private static String fmtTime(int sec) {
        int m = sec / 60;
        int s = sec % 60;
        return String.format(Locale.US, "%02d:%02d", m, s);
    }

    private void collectWords(String json, List<Word> out, double offsetSec, double minAbsSec) {
        if (json == null || json.isEmpty()) return;
        try {
            JSONObject o = new JSONObject(json);
            JSONArray arr = o.optJSONArray("result");
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject w = arr.getJSONObject(i);
                    String word = w.optString("word", "").trim();
                    if (word.isEmpty()) continue;
                    double s = w.optDouble("start", -1);
                    double e = w.optDouble("end", -1);
                    if (s >= 0) s += offsetSec;
                    if (e >= 0) e += offsetSec;
                    if (minAbsSec >= 0 && s >= 0 && s < minAbsSec) continue;
                    out.add(new Word(word, s, e));
                }
            } else {
                String text = o.optString("text", "").trim();
                if (!text.isEmpty()) {
                    String t = o.optString("partial", "").trim();
                    if (t.isEmpty()) out.add(new Word(text, -1, -1));
                }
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

    // ── 文件工具 ════════════════════════════════════════════════════════

    private static String readText(File f) throws IOException {
        try (FileInputStream in = new FileInputStream(f)) {
            byte[] b = new byte[(int) Math.min(f.length(), Integer.MAX_VALUE)];
            int off = 0;
            int n;
            while (off < b.length && (n = in.read(b, off, b.length - off)) > 0) off += n;
            return new String(b, 0, off, "UTF-8");
        }
    }

    private static void writeAtomic(File target, String content) throws IOException {
        File parent = target.getParentFile();
        if (parent != null && !parent.exists()) {
            //noinspection ResultOfMethodCallIgnored
            parent.mkdirs();
        }
        File tmp = new File(parent, target.getName() + ".tmp");
        try (FileOutputStream fos = new FileOutputStream(tmp)) {
            fos.write(content.getBytes("UTF-8"));
            fos.flush();
        }
        if (target.exists()) {
            //noinspection ResultOfMethodCallIgnored
            target.delete();
        }
        if (!tmp.renameTo(target)) {
            try (FileInputStream in = new FileInputStream(tmp); FileOutputStream out = new FileOutputStream(target)) {
                byte[] b = new byte[8192];
                int n;
                while ((n = in.read(b)) > 0) out.write(b, 0, n);
            }
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
        }
    }

    private static void deleteDir(File dir) {
        if (dir == null || !dir.exists()) return;
        File[] files = dir.listFiles();
        if (files != null) {
            for (File f : files) {
                if (f.isDirectory()) deleteDir(f);
                else {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
            }
        }
        //noinspection ResultOfMethodCallIgnored
        dir.delete();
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
